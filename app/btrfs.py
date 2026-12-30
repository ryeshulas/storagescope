"""Btrfs helpers: measure the real (exclusive) space held by snapshots.

A snapshot looks like a full copy of a share, but shares its data blocks with
the live files. Only blocks that changed or were deleted after the snapshot
cost extra space; that is the snapshot's "exclusive" size.
"""
import logging
import os
import shutil
import subprocess

from . import config

log = logging.getLogger("storagescope.btrfs")
BTRFS_SUBVOL_INO = 256  # inode number of every Btrfs subvolume root


def available():
    return shutil.which("btrfs") is not None


def _run(args, timeout=120):
    return subprocess.run(args, capture_output=True, text=True, timeout=timeout)


def is_btrfs(path):
    try:
        r = _run(["stat", "-f", "-c", "%T", path], timeout=10)
        return r.stdout.strip() == "btrfs"
    except Exception:
        return False


def find_snapshots(root, maxdepth=4):
    """Subvolume roots below a snapshot folder (not descending into them)."""
    found = []

    def walk(path, depth):
        try:
            entries = list(os.scandir(path))
        except OSError:
            return
        for e in entries:
            try:
                if not e.is_dir(follow_symlinks=False):
                    continue
                if e.stat(follow_symlinks=False).st_ino == BTRFS_SUBVOL_INO:
                    found.append(e.path)
                elif depth < maxdepth:
                    walk(e.path, depth + 1)
            except OSError:
                continue

    walk(root, 1)
    return sorted(found)


class QgroupCache:
    """`btrfs qgroup show` output per filesystem, read once per scan."""

    def __init__(self):
        self._maps = {}

    def get(self, path):
        try:
            key = os.stat(path).st_dev  # differs per subvolume, but fine as cache key
        except OSError:
            return None
        if key in self._maps:
            return self._maps[key]
        m = None
        try:
            r = _run(["btrfs", "qgroup", "show", "--raw", path])
            if r.returncode == 0:
                m = {}
                for line in r.stdout.splitlines():
                    parts = line.split()
                    if len(parts) >= 3 and parts[0].startswith("0/"):
                        try:
                            m[int(parts[0][2:])] = (int(parts[1]), int(parts[2]))
                        except ValueError:
                            pass
                if not m:
                    m = None
            else:
                log.info("qgroups unavailable on %s: %s", path, r.stderr.strip())
        except Exception as ex:  # noqa: BLE001
            log.info("qgroup show failed: %s", ex)
        self._maps[key] = m
        return m


def rootid(path):
    try:
        r = _run(["btrfs", "inspect-internal", "rootid", path], timeout=30)
        return int(r.stdout.strip()) if r.returncode == 0 else None
    except Exception:
        return None


def du_exclusive(path):
    """Fallback when quotas are off. Slow on big snapshots."""
    try:
        r = _run(["btrfs", "filesystem", "du", "-s", "--raw", path], timeout=config.SNAPSHOT_DU_TIMEOUT)
        if r.returncode != 0:
            return None
        last = r.stdout.strip().splitlines()[-1].split()
        return int(last[0]), int(last[1])  # total, exclusive
    except Exception as ex:  # noqa: BLE001
        log.warning("btrfs du failed on %s: %s", path, ex)
        return None


def measure(snapshot_root, qcache):
    """Return (method, [(path, referenced, exclusive), ...]) for a snapshot folder."""
    if not (config.MEASURE_SNAPSHOTS and available() and is_btrfs(snapshot_root)):
        return "none", []
    snaps = find_snapshots(snapshot_root)
    if not snaps:
        return "none", []
    qmap = qcache.get(snapshot_root)
    out = []
    method = "qgroup" if qmap else "du"
    for s in snaps:
        val = None
        if qmap:
            sid = rootid(s)
            if sid is not None and sid in qmap:
                val = qmap[sid]
        if val is None:
            res = du_exclusive(s)
            if res:
                val = res
                method = "du" if not qmap else method
        if val is not None:
            out.append((s, val[0], val[1]))
    return method, out
