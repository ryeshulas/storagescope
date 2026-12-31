"""Reads reports from StorageScope on other NAS systems.

The browser only talks to this server, which passes a fixed set of API calls on
to the systems listed in PEERS.
"""
import http.client
import logging
from urllib.parse import urlsplit

log = logging.getLogger("storagescope.peers")

READ = {"status", "scans", "overview", "usage", "shares", "filetypes", "files",
        "duplicates", "history", "history/top"}
CONNECT_TIMEOUT = 4   # a NAS that is switched off should not hang the page
READ_TIMEOUT = 60


class PeerError(Exception):
    pass


def allowed(method, path):
    return path in READ if method == "GET" else (method, path) == ("POST", "scan")


def fetch(peer, method, path, query=""):
    """Return (status code, JSON body) from a linked system."""
    u = urlsplit(peer["url"])
    cls = http.client.HTTPSConnection if u.scheme == "https" else http.client.HTTPConnection
    conn = cls(u.hostname, u.port, timeout=CONNECT_TIMEOUT)
    try:
        conn.connect()
        conn.sock.settimeout(READ_TIMEOUT)
        conn.request(method, f"{u.path}/api/{path}" + (f"?{query}" if query else ""),
                     headers={"Accept": "application/json"})
        r = conn.getresponse()
        body = r.read()
    except (OSError, http.client.HTTPException) as ex:
        log.warning("cannot reach %s: %s", peer["name"], ex)
        raise PeerError(f"Can't reach {peer['name']}. Check that it is on and StorageScope is running there.") from ex
    finally:
        conn.close()
    if not r.getheader("Content-Type", "").startswith("application/json"):
        raise PeerError(f"{peer['name']} answered, but not as StorageScope. Check its address in PEERS.")
    return r.status, body
