"""SQLite storage."""
import os
import sqlite3
import threading

from . import config

SCHEMA = """
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS scans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    started REAL, finished REAL,
    status TEXT,                 -- running | done | failed
    error TEXT,
    total_size INTEGER DEFAULT 0, total_files INTEGER DEFAULT 0,
    errors INTEGER DEFAULT 0,
    atime_mode TEXT,             -- relatime | noatime | strictatime | unknown
    snapshot_method TEXT,        -- qgroup | du | none
    full_detail INTEGER DEFAULT 1
);
CREATE TABLE IF NOT EXISTS volumes (
    scan_id INTEGER, label TEXT, path TEXT,
    total INTEGER, used INTEGER, free INTEGER,
    files_size INTEGER, snapshot_size INTEGER
);
-- one row per folder; kind: volume | share | dir | snapshots | snapshot | other
CREATE TABLE IF NOT EXISTS dirs (
    scan_id INTEGER, id INTEGER, parent_id INTEGER,
    name TEXT, path TEXT, depth INTEGER, volume TEXT, kind TEXT,
    size INTEGER, files INTEGER, own_size INTEGER, own_files INTEGER,
    PRIMARY KEY (scan_id, id)
);
CREATE INDEX IF NOT EXISTS dirs_parent ON dirs(scan_id, parent_id);
CREATE INDEX IF NOT EXISTS dirs_path ON dirs(scan_id, path);
CREATE INDEX IF NOT EXISTS dirs_path_only ON dirs(path);
CREATE TABLE IF NOT EXISTS filetypes (
    scan_id INTEGER, share TEXT, category TEXT, ext TEXT, files INTEGER, size INTEGER,
    volume TEXT DEFAULT ''       -- volume folder name; '' = unknown (reports from before this column)
);
CREATE INDEX IF NOT EXISTS ft_scan ON filetypes(scan_id);
-- kind: largest | oldest | newest | accessed
CREATE TABLE IF NOT EXISTS topfiles (
    scan_id INTEGER, kind TEXT, path TEXT, share TEXT, category TEXT,
    size INTEGER, mtime REAL, atime REAL
);
CREATE INDEX IF NOT EXISTS tf_scan ON topfiles(scan_id, kind);
CREATE TABLE IF NOT EXISTS dupgroups (
    scan_id INTEGER, gid INTEGER, size INTEGER, count INTEGER, hash TEXT
);
CREATE INDEX IF NOT EXISTS dg_scan ON dupgroups(scan_id);
CREATE TABLE IF NOT EXISTS dupfiles (
    scan_id INTEGER, gid INTEGER, path TEXT, share TEXT, mtime REAL
);
CREATE INDEX IF NOT EXISTS df_scan ON dupfiles(scan_id, gid);
CREATE TABLE IF NOT EXISTS hashcache (
    path TEXT PRIMARY KEY, size INTEGER, mtime_ns INTEGER, ino INTEGER,
    phash TEXT, fhash TEXT, seen INTEGER
);
"""

_local = threading.local()


def connect():
    """One connection per thread."""
    conn = getattr(_local, "conn", None)
    if conn is None:
        os.makedirs(config.DATA_DIR, exist_ok=True)
        conn = sqlite3.connect(config.DB_PATH, timeout=60)
        conn.row_factory = sqlite3.Row
        _local.conn = conn
    return conn


def init():
    conn = connect()
    conn.executescript(SCHEMA)
    _add_filetype_volume(conn)
    # A scan that was running when the container stopped will never finish.
    conn.execute("UPDATE scans SET status='failed', error='interrupted' WHERE status='running'")
    conn.commit()


def _add_filetype_volume(conn):
    """Upgrade databases made before file types were stored per volume. A share
    name that exists on one volume only tells us the volume; others stay ''."""
    if any(c["name"] == "volume" for c in conn.execute("PRAGMA table_info(filetypes)")):
        return
    conn.execute("ALTER TABLE filetypes ADD COLUMN volume TEXT DEFAULT ''")
    for (sid,) in conn.execute("SELECT DISTINCT scan_id FROM filetypes").fetchall():
        vols = [r[0] for r in conn.execute("SELECT path FROM volumes WHERE scan_id=?", (sid,))]
        if len(vols) == 1:
            conn.execute("UPDATE filetypes SET volume=? WHERE scan_id=?", (vols[0], sid))
            continue
        where = {}
        for name, path in conn.execute(
                "SELECT name,path FROM dirs WHERE scan_id=? AND depth=1 AND kind='share'", (sid,)):
            where.setdefault(name, set()).add(path.split("/", 1)[0])
        conn.executemany("UPDATE filetypes SET volume=? WHERE scan_id=? AND share=?",
                         [(next(iter(v)), sid, name) for name, v in where.items() if len(v) == 1])
    conn.commit()


def prune():
    """Keep KEEP_SCANS scans; older-than-KEEP_FULL_SCANS keep only shallow folders."""
    conn = connect()
    ids = [r[0] for r in conn.execute(
        "SELECT id FROM scans WHERE status='done' ORDER BY id DESC")]
    drop = ids[config.KEEP_SCANS:]
    for sid in drop:
        for t in ("dirs", "volumes", "filetypes", "topfiles", "dupgroups", "dupfiles"):
            conn.execute(f"DELETE FROM {t} WHERE scan_id=?", (sid,))
        conn.execute("DELETE FROM scans WHERE id=?", (sid,))
    for sid in ids[config.KEEP_FULL_SCANS:config.KEEP_SCANS]:
        row = conn.execute("SELECT full_detail FROM scans WHERE id=?", (sid,)).fetchone()
        if row and row[0]:
            conn.execute("DELETE FROM dirs WHERE scan_id=? AND depth>? AND kind NOT IN ('snapshot','snapshots','other')",
                         (sid, config.HISTORY_DEPTH))
            for t in ("topfiles", "dupgroups", "dupfiles"):
                conn.execute(f"DELETE FROM {t} WHERE scan_id=?", (sid,))
            conn.execute("UPDATE scans SET full_detail=0 WHERE id=?", (sid,))
    # failed scans older than the newest 5 rows
    conn.execute("""DELETE FROM scans WHERE status='failed' AND id NOT IN
                    (SELECT id FROM scans ORDER BY id DESC LIMIT 5)""")
    # forget hash cache entries not seen for 30 days
    conn.execute("DELETE FROM hashcache WHERE seen < strftime('%s','now') - 30*86400")
    conn.commit()
    if drop:
        conn.execute("VACUUM")
