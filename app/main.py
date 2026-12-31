"""Web API, scheduler and static UI."""
import datetime as dt
import logging
import os
import threading
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles

from . import config, db, peers, scanner
from .filetypes import ORDER

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("storagescope")

STATIC = os.path.join(os.path.dirname(__file__), "static")


# ---------------- scheduler ----------------
def next_run():
    if not config.SCAN_TIME:
        return None
    try:
        h, m = (int(x) for x in config.SCAN_TIME.split(":"))
    except ValueError:
        return None
    now = dt.datetime.now()
    t = now.replace(hour=h, minute=m, second=0, microsecond=0)
    if t <= now:
        t += dt.timedelta(days=1)
    return t


def scheduler():
    while True:
        nr = next_run()
        if nr is None:
            return
        time.sleep(max(1, min(60, (nr - dt.datetime.now()).total_seconds())))
        if dt.datetime.now() >= nr:
            log.info("scheduled scan starting")
            scanner.start_scan()
            time.sleep(61)


@asynccontextmanager
async def lifespan(_app):
    db.init()
    threading.Thread(target=scheduler, name="scheduler", daemon=True).start()
    if config.SCAN_ON_START and not latest_scan_id():
        scanner.start_scan()
    yield


app = FastAPI(title="StorageScope", lifespan=lifespan)


# ---------------- helpers ----------------
def q(sql, *args):
    return [dict(r) for r in db.connect().execute(sql, args).fetchall()]


def one(sql, *args):
    r = db.connect().execute(sql, args).fetchone()
    return dict(r) if r else None


def latest_scan_id():
    r = one("SELECT id FROM scans WHERE status='done' ORDER BY id DESC LIMIT 1")
    return r["id"] if r else None


def resolve_scan(scan):
    sid = scan or latest_scan_id()
    if not sid:
        raise HTTPException(404, "No completed scan yet")
    return sid


def prev_scan_id(sid):
    r = one("SELECT id FROM scans WHERE status='done' AND id<? ORDER BY id DESC LIMIT 1", sid)
    return r["id"] if r else None


def with_delta(rows, sid):
    pid = prev_scan_id(sid)
    if not pid or not rows:
        return rows
    paths = [r["path"] for r in rows]
    prev = {}
    for i in range(0, len(paths), 500):
        chunk = paths[i:i + 500]
        marks = ",".join("?" * len(chunk))
        for r in q(f"SELECT path,size FROM dirs WHERE scan_id=? AND path IN ({marks})", pid, *chunk):
            prev[r["path"]] = r["size"]
    for r in rows:
        if r["path"] in prev:
            r["delta"] = r["size"] - prev[r["path"]]
    return rows


# ---------------- API ----------------
@app.get("/api/status")
def status():
    nr = next_run()
    last = one("SELECT * FROM scans ORDER BY id DESC LIMIT 1")
    return {"progress": scanner.PROGRESS, "next_run": nr.timestamp() if nr else None,
            "last": last, "version": config.VERSION, "build": config.BUILD, "scan_time": config.SCAN_TIME,
            "duplicates": config.DUPLICATES, "keep_scans": config.KEEP_SCANS}


@app.post("/api/scan")
def scan_now():
    if not scanner.start_scan():
        raise HTTPException(409, "A scan is already running")
    return {"ok": True}


@app.get("/api/scans")
def scans():
    return q("SELECT id,started,finished,status,error,total_size,total_files,errors,atime_mode,"
             "snapshot_method,full_detail FROM scans ORDER BY id")


@app.get("/api/overview")
def overview(scan: int | None = None):
    sid = resolve_scan(scan)
    info = one("SELECT * FROM scans WHERE id=?", sid)
    vols = q("SELECT label,path,total,used,free,files_size,snapshot_size FROM volumes WHERE scan_id=? ORDER BY label", sid)
    root = one("SELECT id FROM dirs WHERE scan_id=? AND kind='root'", sid)
    top = with_delta(q("SELECT id,name,path,volume,kind,size,files FROM dirs WHERE scan_id=? AND parent_id=?"
                       " ORDER BY size DESC", sid, root["id"]), sid) if root else []
    growth = []
    pid = prev_scan_id(sid)
    if pid:
        growth = q("""SELECT c.id, c.name, c.path, c.volume, c.size, c.size - p.size AS delta
                      FROM dirs c JOIN dirs p ON p.scan_id=? AND p.path=c.path
                      WHERE c.scan_id=? AND c.depth BETWEEN 1 AND 3 AND c.kind IN ('share','dir','snapshots')
                      AND c.size != p.size ORDER BY ABS(c.size - p.size) DESC LIMIT 10""", pid, sid)
    dups = one("SELECT COUNT(*) AS groups, COALESCE(SUM(size*(count-1)),0) AS wasted FROM dupgroups WHERE scan_id=?", sid)
    return {"scan": info, "volumes": vols, "top": top, "growth": growth, "duplicates": dups,
            "previous": pid}


@app.get("/api/usage")
def usage(scan: int | None = None, id: int | None = None):
    sid = resolve_scan(scan)
    node = (one("SELECT * FROM dirs WHERE scan_id=? AND id=?", sid, id) if id
            else one("SELECT * FROM dirs WHERE scan_id=? AND kind='root'", sid))
    if not node:
        raise HTTPException(404, "Folder not in this scan (older scans keep only the top levels)")
    crumbs, cur = [], node
    while cur:
        crumbs.insert(0, {"id": cur["id"], "name": cur["name"]})
        cur = one("SELECT id,name,parent_id FROM dirs WHERE scan_id=? AND id=?", sid,
                  cur["parent_id"]) if cur["parent_id"] else None
    kids = q("SELECT id,name,path,volume,kind,size,files FROM dirs WHERE scan_id=? AND parent_id=? ORDER BY size DESC",
             sid, node["id"])
    kids = with_delta(kids, sid)
    if node["kind"] not in ("root",) and node["own_files"]:
        kids.append({"id": None, "name": "(files in this folder)", "path": node["path"] + "/.", "volume": node["volume"],
                     "kind": "files", "size": node["own_size"], "files": node["own_files"]})
        kids.sort(key=lambda r: -r["size"])
    for k in kids:
        k["drill"] = k["kind"] in ("share", "dir", "snapshots") and bool(k["id"])
    vols = q("SELECT path,label,total,used,free FROM volumes WHERE scan_id=?", sid)
    return {"node": node, "crumbs": crumbs, "children": kids, "volumes": vols}


@app.get("/api/shares")
def shares(scan: int | None = None):
    sid = resolve_scan(scan)
    return [r["share"] for r in q("SELECT share FROM filetypes WHERE scan_id=? GROUP BY share ORDER BY SUM(size) DESC", sid)]


@app.get("/api/filetypes")
def filetypes(scan: int | None = None, share: str | None = None, category: str | None = None):
    sid = resolve_scan(scan)
    where, args = "scan_id=?", [sid]
    if share:
        where += " AND share=?"
        args.append(share)
    if category:
        rows = q(f"SELECT CASE ext WHEN '' THEN '(no extension)' ELSE ext END AS name, volume, SUM(files) AS files,"
                 f" SUM(size) AS size FROM filetypes WHERE {where} AND category=? GROUP BY volume, ext ORDER BY size DESC",
                 *args, category)
    else:
        rows = q(f"SELECT category AS name, volume, SUM(files) AS files, SUM(size) AS size FROM filetypes WHERE {where}"
                 f" GROUP BY volume, category ORDER BY size DESC", *args)
    vols = q("SELECT path,label FROM volumes WHERE scan_id=? ORDER BY label", sid)
    return {"rows": rows, "order": ORDER, "volumes": vols}


@app.get("/api/files")
def files(kind: str = "largest", scan: int | None = None, share: str | None = None,
          category: str | None = None, limit: int = Query(200, le=2000)):
    if kind not in ("largest", "oldest", "newest", "accessed"):
        raise HTTPException(400, "bad kind")
    sid = resolve_scan(scan)
    order = {"largest": "size DESC", "oldest": "mtime ASC", "newest": "mtime DESC", "accessed": "atime ASC"}[kind]
    where, args = "scan_id=? AND kind=?", [sid, kind]
    if share:
        where += " AND share=?"
        args.append(share)
    if category:
        where += " AND category=?"
        args.append(category)
    return q(f"SELECT path,share,category,size,mtime,atime FROM topfiles WHERE {where} ORDER BY {order} LIMIT ?",
             *args, limit)


@app.get("/api/duplicates")
def duplicates(scan: int | None = None, share: str | None = None, limit: int = Query(300, le=5000)):
    sid = resolve_scan(scan)
    if share:
        groups = q("""SELECT g.* FROM dupgroups g WHERE g.scan_id=? AND EXISTS
                      (SELECT 1 FROM dupfiles f WHERE f.scan_id=g.scan_id AND f.gid=g.gid AND f.share=?)
                      ORDER BY g.size*(g.count-1) DESC LIMIT ?""", sid, share, limit)
    else:
        groups = q("SELECT * FROM dupgroups WHERE scan_id=? ORDER BY size*(count-1) DESC LIMIT ?", sid, limit)
    for g in groups:
        g["files"] = q("SELECT path,share,mtime FROM dupfiles WHERE scan_id=? AND gid=? ORDER BY mtime", sid, g["gid"])
        g["wasted"] = g["size"] * (g["count"] - 1)
    tot = one("SELECT COUNT(*) AS groups, COALESCE(SUM(size*(count-1)),0) AS wasted FROM dupgroups WHERE scan_id=?", sid)
    return {"groups": groups, "total": tot}


@app.get("/api/history")
def history(path: str = ""):
    rows = q("""SELECT s.id AS scan_id, s.started, d.size, d.files FROM scans s
                JOIN dirs d ON d.scan_id=s.id AND d.path=?
                WHERE s.status='done' ORDER BY s.id""", path)
    return rows


@app.get("/api/history/top")
def history_top(n: int = 8):
    """Size of the biggest current shares across every scan, for the trend chart."""
    sid = latest_scan_id()
    if not sid:
        return {"series": [], "scans": []}
    tops = q("SELECT path,name,volume FROM dirs WHERE scan_id=? AND depth=1 ORDER BY size DESC LIMIT ?", sid, n)
    scans_ = q("SELECT id,started,total_size FROM scans WHERE status='done' ORDER BY id")
    series = []
    for t in tops:
        pts = {r["scan_id"]: r["size"] for r in
               q("SELECT scan_id,size FROM dirs WHERE path=?", t["path"])}
        series.append({"name": t["name"], "volume": t["volume"], "path": t["path"],
                       "points": [pts.get(s["id"]) for s in scans_]})
    return {"series": series, "scans": scans_}


# ---------------- other systems ----------------
@app.get("/api/systems")
def systems():
    """This system (id 0) and the linked ones, in PEERS order."""
    return [{"id": i, "name": n} for i, n in
            enumerate([config.SYSTEM_NAME] + [p["name"] for p in config.PEERS])]


@app.api_route("/api/peer/{pid}/{path:path}", methods=["GET", "POST"])
def peer(pid: int, path: str, request: Request):
    if not 1 <= pid <= len(config.PEERS):
        raise HTTPException(404, "Unknown system")
    if not peers.allowed(request.method, path):
        raise HTTPException(404, "Not available for linked systems")
    try:
        code, body = peers.fetch(config.PEERS[pid - 1], request.method, path, request.url.query)
    except peers.PeerError as ex:
        raise HTTPException(502, str(ex)) from ex
    return Response(body, status_code=code, media_type="application/json")


# ---------------- UI ----------------
app.mount("/static", StaticFiles(directory=STATIC), name="static")


@app.get("/")
def index():
    # The version in the asset links makes browsers load the new files after an update.
    with open(os.path.join(STATIC, "index.html"), encoding="utf-8") as f:
        page = f.read().replace("{{VERSION}}", config.VERSION).replace("{{BUILD}}", config.BUILD)
    return HTMLResponse(page, headers={"Cache-Control": "no-cache"})
