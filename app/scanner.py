"""The nightly scan: walks every volume once and stores everything the UI shows."""
import fnmatch
import hashlib
import heapq
import logging
import os
import stat as statmod
import threading
import time
from collections import defaultdict

from . import btrfs, config, db
from .filetypes import split_ext

log = logging.getLogger("storagescope.scan")

PROGRESS = {"running": False, "phase": "", "files": 0, "dirs": 0, "bytes": 0,
            "current": "", "started": None, "scan_id": None}
_lock = threading.Lock()

LIST_MIN_SIZE = 100 * 1024     # oldest / newest / accessed lists ignore tiny files
PARTIAL = 64 * 1024            # bytes read from each end for the quick duplicate check
CHUNK = 4 * 1024 * 1024
O_NOATIME = getattr(os, "O_NOATIME", 0)


def volume_label(name):
    low = name.lower()
    if low.startswith("volume") and low[6:].isdigit():
        return f"Volume {low[6:]}"
    return name


def nested_mounts(root):
    """Mount points inside the scanned tree (e.g. Docker overlay 'merged' folders
    that come along with a recursive bind mount). Walking them would count the
    same data twice, so they are skipped. Volume roots themselves are kept."""
    out = set()
    try:
        with open("/proc/self/mountinfo") as f:
            for line in f:
                mnt = line.split()[4].encode().decode("unicode_escape")
                rest = mnt[len(root):].strip("/")
                if mnt.startswith(root.rstrip("/") + "/") and "/" in rest:
                    out.add(mnt)
    except OSError:
        pass
    return out


def atime_mode(path):
    """How the volume records access times, from /proc/self/mountinfo."""
    best, mode = "", "unknown"
    try:
        with open("/proc/self/mountinfo") as f:
            for line in f:
                parts = line.split()
                mnt = parts[4]
                if path == mnt or path.startswith(mnt.rstrip("/") + "/"):
                    if len(mnt) >= len(best):
                        opts = parts[5] + "," + line.split(" - ")[-1]
                        best = mnt
                        mode = ("noatime" if "noatime" in opts else
                                "strictatime" if "strictatime" in opts else "relatime")
    except OSError:
        pass
    return mode


class TopN:
    """Keeps the N largest keys without sorting everything."""

    def __init__(self, n):
        self.n, self.h = n, []

    def offer(self, key, item):
        if len(self.h) < self.n:
            heapq.heappush(self.h, (key, item))
        elif key > self.h[0][0]:
            heapq.heapreplace(self.h, (key, item))

    def items(self):
        return [i for _, i in sorted(self.h, key=lambda x: x[0], reverse=True)]


class Scanner:
    def __init__(self):
        self.conn = db.connect()
        self.next_id = 0
        self.rows = []
        self.ft = defaultdict(lambda: [0, 0])
        self.largest = TopN(config.TOP_N)
        self.oldest = TopN(config.TOP_N)
        self.newest = TopN(config.TOP_N)
        self.accessed = TopN(config.TOP_N)
        self.cands = defaultdict(list)
        self.seen_links = set()
        self.errors = 0
        self.qcache = btrfs.QgroupCache()
        self.snap_method = "none"
        self.skip_mounts = nested_mounts(config.SCAN_ROOT)

    # ---------- helpers ----------
    def _id(self):
        self.next_id += 1
        return self.next_id

    def _row(self, *r):
        self.rows.append((self.scan_id,) + r)
        if len(self.rows) >= 5000:
            self._flush()

    def _flush(self):
        if self.rows:
            self.conn.executemany(
                "INSERT INTO dirs (scan_id,id,parent_id,name,path,depth,volume,kind,size,files,own_size,own_files)"
                " VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", self.rows)
            self.rows = []

    @staticmethod
    def _excluded(name, rel):
        for p in config.EXCLUDE:
            if fnmatch.fnmatch(name, p) or fnmatch.fnmatch(rel, p) or fnmatch.fnmatch(rel, p.strip("/")):
                return True
        return False

    # ---------- walking ----------
    def _file(self, entry, rel, share):
        try:
            st = entry.stat(follow_symlinks=False)
        except OSError:
            self.errors += 1
            return 0
        if not statmod.S_ISREG(st.st_mode):
            return None
        if st.st_nlink > 1:  # hardlinks (e.g. torrents <-> movies) count once
            key = (st.st_dev, st.st_ino)
            if key in self.seen_links:
                return None
            self.seen_links.add(key)
        size = st.st_size
        ext, cat = split_ext(entry.name)
        t = self.ft[(share, cat, ext, rel.split("/", 1)[0])]
        t[0] += 1
        t[1] += size
        P = PROGRESS
        P["files"] += 1
        P["bytes"] += size
        item = None
        if not self.largest.h or size > self.largest.h[0][0] or len(self.largest.h) < self.largest.n:
            item = (rel, share, cat, size, st.st_mtime, st.st_atime)
            self.largest.offer(size, item)
        if size >= LIST_MIN_SIZE:
            item = item or (rel, share, cat, size, st.st_mtime, st.st_atime)
            self.oldest.offer(-st.st_mtime, item)
            self.newest.offer(st.st_mtime, item)
            self.accessed.offer(-st.st_atime, item)
        if config.DUPLICATES and size >= config.DUP_MIN_SIZE:
            self.cands[size].append((entry.path, rel, share, st.st_ino, st.st_mtime_ns, st.st_mtime))
        return size

    def _snapshots(self, path, rel, parent_id, depth, vol, share):
        method, snaps = btrfs.measure(path, self.qcache)
        if method != "none":
            self.snap_method = method if self.snap_method in ("none", method) else "mixed"
        my_id = self._id()
        total = 0
        for spath, _ref, excl in snaps:
            name = os.path.relpath(spath, path)
            self._row(self._id(), my_id, name, rel + "/" + name, depth + 1, vol, "snapshot", excl, 0, excl, 0)
            total += excl
        self._row(my_id, parent_id, os.path.basename(path), rel, depth, vol,
                  "snapshots" if method != "none" else "snapshots-unmeasured", total, 0, 0, 0)
        return total

    def _walk(self, path, rel, parent_id, depth, vol, share, kind="dir"):
        my_id = self._id()
        size = files = own_size = own_files = 0
        PROGRESS["dirs"] += 1
        PROGRESS["current"] = rel
        try:
            entries = list(os.scandir(path))
        except OSError:
            self.errors += 1
            entries = []
        for e in entries:
            erel = f"{rel}/{e.name}"
            try:
                is_dir = e.is_dir(follow_symlinks=False)
            except OSError:
                self.errors += 1
                continue
            if self._excluded(e.name, erel.split("/", 1)[-1]) or e.path in self.skip_mounts:
                continue
            if is_dir:
                if e.name in config.SNAPSHOT_DIRS:
                    size += self._snapshots(e.path, erel, my_id, depth + 1, vol, share or e.name)
                    continue
                s, f = self._walk(e.path, erel, my_id, depth + 1, vol, share or e.name,
                                  "share" if depth == 0 else "dir")
                size += s
                files += f
            else:
                s = self._file(e, erel, share or "(volume root)")
                if s is not None:
                    size += s
                    files += 1
                    own_size += s
                    own_files += 1
        self._row(my_id, parent_id, os.path.basename(path), rel, depth, vol, kind,
                  size, files, own_size, own_files)
        return size, files

    # ---------- duplicates ----------
    def _open(self, path):
        try:
            return os.open(path, os.O_RDONLY | O_NOATIME)
        except PermissionError:
            return os.open(path, os.O_RDONLY)

    def _partial(self, path, size):
        h = hashlib.blake2b(digest_size=16)
        fd = self._open(path)
        try:
            h.update(os.pread(fd, PARTIAL, 0))
            if size > PARTIAL * 2:
                h.update(os.pread(fd, PARTIAL, size - PARTIAL))
        finally:
            os.close(fd)
        return h.hexdigest()

    def _full(self, path):
        h = hashlib.blake2b(digest_size=20)
        fd = self._open(path)
        try:
            while True:
                b = os.read(fd, CHUNK)
                if not b:
                    break
                h.update(b)
        finally:
            os.close(fd)
        return h.hexdigest()

    def _duplicates(self):
        PROGRESS["phase"] = "Finding duplicates"
        groups = {s: v for s, v in self.cands.items() if len(v) > 1}
        self.cands = None
        now = int(time.time())
        cache = {}
        budget = config.DUP_MAX_HASH_GB * 1024 ** 3
        hashed = 0

        def cached(f):
            if f[1] not in cache:
                r = self.conn.execute("SELECT size,mtime_ns,ino,phash,fhash FROM hashcache WHERE path=?",
                                      (f[1],)).fetchone()
                cache[f[1]] = dict(r) if r else None
            c = cache[f[1]]
            return c if c and c["mtime_ns"] == f[4] and c["ino"] == f[3] else None

        updates = {}
        by_partial = defaultdict(list)
        for size, files in groups.items():
            for f in files:
                c = cached(f)
                ph = c["phash"] if c else None
                if not ph:
                    try:
                        ph = self._partial(f[0], size)
                    except OSError:
                        self.errors += 1
                        continue
                updates[f[1]] = [size, f[4], f[3], ph, c["fhash"] if c and c["phash"] == ph else None]
                by_partial[(size, ph)].append(f)
        by_full = defaultdict(list)
        for (size, _ph), files in by_partial.items():
            if len(files) < 2:
                continue
            for f in files:
                u = updates[f[1]]
                fh = u[4]
                if not fh:
                    if hashed > budget:
                        continue
                    PROGRESS["current"] = f[1]
                    try:
                        fh = self._full(f[0])
                    except OSError:
                        self.errors += 1
                        continue
                    hashed += size
                    u[4] = fh
                by_full[(size, fh)].append(f)
        self.conn.executemany(
            "INSERT OR REPLACE INTO hashcache (path,size,mtime_ns,ino,phash,fhash,seen) VALUES (?,?,?,?,?,?,?)",
            [(p, u[0], u[1], u[2], u[3], u[4], now) for p, u in updates.items()])
        gid = 0
        for (size, fh), files in sorted(by_full.items(), key=lambda kv: -kv[0][0] * (len(kv[1]) - 1)):
            if len(files) < 2:
                continue
            gid += 1
            self.conn.execute("INSERT INTO dupgroups VALUES (?,?,?,?,?)",
                              (self.scan_id, gid, size, len(files), fh))
            self.conn.executemany("INSERT INTO dupfiles VALUES (?,?,?,?,?)",
                                  [(self.scan_id, gid, f[1], f[2], f[5]) for f in files])
        if hashed > budget:
            log.info("duplicate hashing budget reached; remaining files continue next scan")

    # ---------- main ----------
    def run(self):
        started = time.time()
        cur = self.conn.execute("INSERT INTO scans (started,status) VALUES (?, 'running')", (started,))
        self.scan_id = cur.lastrowid
        self.conn.commit()
        PROGRESS.update(running=True, phase="Scanning folders", files=0, dirs=0, bytes=0,
                        current="", started=started, scan_id=self.scan_id)
        try:
            vols = [e for e in os.scandir(config.SCAN_ROOT) if e.is_dir()] if os.path.isdir(config.SCAN_ROOT) else []
            vols.sort(key=lambda e: e.name)
            if not vols:
                raise RuntimeError(f"Nothing mounted under {config.SCAN_ROOT}")
            root_id = self._id()
            grand_size = grand_files = 0
            atime = "unknown"
            for v in vols:
                label = volume_label(v.name)
                atime = atime_mode(v.path) if atime == "unknown" else atime
                sv = os.statvfs(v.path)
                total = sv.f_blocks * sv.f_frsize
                free = sv.f_bavail * sv.f_frsize
                used = (sv.f_blocks - sv.f_bfree) * sv.f_frsize
                before_snap = self._snap_total()
                # shares of every volume hang directly under the "All Shares" root
                vsize, vfiles = self._walk_volume(v.path, v.name, root_id, label)
                snap = self._snap_total() - before_snap
                other = used - vsize
                if config.SHOW_UNACCOUNTED and os.path.ismount(v.path) and other > max(used * 0.01, 1024 ** 3):
                    self._row(self._id(), root_id, f"Unaccounted ({label})", f"{v.name}/.unaccounted", 1, label,
                              "other", other, 0, other, 0)
                self.conn.execute("INSERT INTO volumes VALUES (?,?,?,?,?,?,?,?)",
                                  (self.scan_id, label, v.name, total, used, free, vsize - snap, snap))
                grand_size += vsize
                grand_files += vfiles
            self._row(root_id, None, "All Shares", "", 0, "", "root", grand_size, grand_files, 0, 0)
            self._flush()
            self._store_lists()
            if config.DUPLICATES:
                self._duplicates()
            self.conn.execute(
                "UPDATE scans SET finished=?, status='done', total_size=?, total_files=?, errors=?,"
                " atime_mode=?, snapshot_method=? WHERE id=?",
                (time.time(), grand_size, grand_files, self.errors, atime, self.snap_method, self.scan_id))
            self.conn.commit()
            PROGRESS["phase"] = "Cleaning up history"
            db.prune()
            log.info("scan %s done: %s files, %.1f GB in %.0fs", self.scan_id, grand_files,
                     grand_size / 1e9, time.time() - started)
        except Exception as ex:  # noqa: BLE001
            log.exception("scan failed")
            self.conn.rollback()
            self.conn.execute("UPDATE scans SET finished=?, status='failed', error=? WHERE id=?",
                              (time.time(), str(ex), self.scan_id))
            self.conn.commit()
        finally:
            PROGRESS.update(running=False, phase="", current="")

    def _snap_total(self):
        return getattr(self, "_snap_acc", 0)

    def _walk_volume(self, path, vname, root_id, label):
        """Walk one volume: each top-level folder is a share at depth 1."""
        size = files = 0
        try:
            entries = sorted(os.scandir(path), key=lambda e: e.name)
        except OSError:
            self.errors += 1
            return 0, 0
        loose_size = loose_files = 0
        for e in entries:
            rel = f"{vname}/{e.name}"
            try:
                is_dir = e.is_dir(follow_symlinks=False)
            except OSError:
                continue
            if self._excluded(e.name, e.name):
                continue
            if is_dir and e.name in config.SNAPSHOT_DIRS:
                s = self._snapshots(e.path, rel, root_id, 1, label, e.name)
                self._snap_acc = self._snap_total() + s
                size += s
            elif is_dir:
                s, f = self._walk_share(e.path, rel, root_id, label, e.name)
                size += s
                files += f
            else:
                s = self._file(e, rel, "(volume root)")
                if s is not None:
                    loose_size += s
                    loose_files += 1
        if loose_files:
            self._row(self._id(), root_id, f"Files in {label} root", f"{vname}/.rootfiles", 1, label,
                      "files", loose_size, loose_files, loose_size, loose_files)
            size += loose_size
            files += loose_files
        return size, files

    def _walk_share(self, path, rel, root_id, label, share):
        # Wrap _snapshots so nested @snapshot folders inside a share are tallied too.
        orig = self._snapshots

        def tally(*a, **k):
            s = orig(*a, **k)
            self._snap_acc = self._snap_total() + s
            return s

        self._snapshots = tally
        try:
            return self._walk(path, rel, root_id, 1, label, share, "share")
        finally:
            self._snapshots = orig

    def _store_lists(self):
        rows = []
        for kind, top in (("largest", self.largest), ("oldest", self.oldest),
                          ("newest", self.newest), ("accessed", self.accessed)):
            for (rel, share, cat, size, mt, at) in top.items():
                rows.append((self.scan_id, kind, rel, share, cat, size, mt, at))
        self.conn.executemany("INSERT INTO topfiles VALUES (?,?,?,?,?,?,?,?)", rows)
        self.conn.executemany("INSERT INTO filetypes (scan_id,share,category,ext,files,size,volume) VALUES (?,?,?,?,?,?,?)",
                              [(self.scan_id, s, c, e, v[0], v[1], vol) for (s, c, e, vol), v in self.ft.items()])


def start_scan():
    """Run a scan in a background thread. Returns False if one is already running."""
    with _lock:
        if PROGRESS["running"]:
            return False
        PROGRESS["running"] = True

    def go():
        Scanner().run()

    threading.Thread(target=go, name="scan", daemon=True).start()
    return True
