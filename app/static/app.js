"use strict";
/* StorageScope UI — no dependencies. */

const COLORS = ["#1a7fe0", "#43b8f5", "#f45b5b", "#f7941d", "#fbbc05", "#1aa31a", "#8bc91a",
  "#a970f0", "#20c29a", "#e05fa8", "#7a8a9c"];
const KIND_COLOR = { snapshots: "#f7941d", "snapshots-unmeasured": "#f7941d", other: "#9aa5b1", files: "#c3ccd6" };
const TYPE_COLOR = {
  "Videos": "#1a7fe0", "Documents": "#43b8f5", "Disk Image files": "#f45b5b", "Pictures": "#f7941d",
  "Other": "#fbbc05", "Zipped files": "#1aa31a", "Executable files": "#8bc91a", "Web pages": "#a970f0",
  "Audio": "#20c29a", "Database files": "#e05fa8",
};

const S = {
  view: "overview", scan: null, scans: [], dir: null, share: "", category: "", typeCat: "",
  sort: { key: "size", desc: true }, histPath: "", status: null,
  sys: 0, systems: [{ id: 0, name: "" }], vol: "", error: "", seq: 0,
};
const $ = (sel) => document.querySelector(sel);
const main = $("#main");
const tip = $("#tooltip");

/* ---------- formatting ---------- */
function bytes(n) {
  if (n == null) return "—";
  const u = ["Bytes", "KB", "MB", "GB", "TB", "PB"];
  let i = 0, v = Math.abs(n);
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return (n < 0 ? "-" : "") + (i === 0 ? v : v.toFixed(v >= 100 ? 1 : 2)) + " " + u[i];
}
function delta(d) {
  if (d == null) return '<span class="muted">—</span>';
  if (Math.abs(d) < 1024 * 1024) return '<span class="muted">no change</span>';
  return `<span class="${d > 0 ? "up" : "down"}">${d > 0 ? "▲ +" : "▼ "}${bytes(d)}</span>`;
}
const num = (n) => (n ?? 0).toLocaleString();
function date(ts, withTime = true) {
  if (!ts) return "—";
  const d = new Date(ts * 1000);
  return withTime ? d.toLocaleString([], { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString();
}
function ago(ts) {
  const s = Date.now() / 1000 - ts;
  if (s < 3600) return Math.round(s / 60) + " min ago";
  if (s < 86400) return Math.round(s / 3600) + " h ago";
  return Math.round(s / 86400) + " days ago";
}
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* Synology encrypts the file and folder names inside an encrypted shared folder
   (eCryptfs), so there is nothing readable to show for them. */
const ENCRYPTED = /^ECRYPTFS_FNEK_ENCRYPTED\./i;
const UNKNOWN = "Unknown - encrypted";
const nice = (name) => (ENCRYPTED.test(name) ? UNKNOWN : name);
const nicePath = (p) => p.split("/").map(nice).filter((n, i, all) => n !== UNKNOWN || all[i - 1] !== UNKNOWN);
const nasPath = (p) => "/" + nicePath(p).join("/");

/* ---------- what the NAS's own folders are for ---------- */
const FOLDER_INFO = {
  "@eadir": "Thumbnails and extra file details made by Synology's indexing. DSM recreates them when needed.",
  "@appstore": "Program files of the apps installed on the NAS.",
  "@appdata": "Data saved by installed apps.",
  "@appconf": "Settings of installed apps.",
  "@apphome": "Private home folders used by installed apps.",
  "@apptemp": "Temporary files of installed apps.",
  "@appshare": "Files that installed apps share with each other.",
  "@docker": "Docker's own storage: images, containers and Docker volumes. Clean it up with Docker or Container Manager, never by deleting files here.",
  "@database": "Databases used by the NAS system and its apps.",
  "@snapshot": "Snapshots of shared folders. Only the extra space each one takes is counted.",
  "@sharesnap": "Synology's snapshots of shared folders. Only the extra space each one takes is counted.",
  "#snapshot": "A browsable view of this folder's snapshots. It takes no extra space itself.",
  ".snapshots": "Snapshots. Only the extra space each one takes is counted.",
  "#recycle": "Recycle bin of this shared folder. Deleted files keep using space until it is emptied.",
  "@recycle": "Recycle bin. Deleted files keep using space until it is emptied.",
  "@tmp": "Temporary files of the NAS system.",
  "@autoupdate": "Downloaded system and app updates.",
  "@download": "Working files of Download Station.",
  "@iscsi": "iSCSI storage (LUNs): virtual disks used by other computers.",
  "@synodrive": "Synology Drive's database and older versions of synced files.",
  "@activebackup": "Working data of Active Backup.",
  "@img_bkp_cache": "Hyper Backup's cache, used to work out what changed since the last backup.",
  "@cloudsync": "Cloud Sync's working data.",
  "@quarantine": "Files set aside by the antivirus app.",
  "@repository": "Virtual Machine Manager's storage.",
  "@guestimage": "Virtual Machine Manager's disk images.",
  "@synofinder-etc-volume": "Universal Search's index and settings.",
  "@synofinder-log": "Universal Search's logs.",
  // Synology
  "@userpreference": "Each user's DSM settings, such as desktop layout and preferences.",
  "@synologyapplicationservice": "Data of Synology Application Service, which gives other Synology apps shared features such as notifications and profile settings.",
  "@s2s": "Working data of Shared Folder Sync, which copies shared folders to another Synology.",
  "@config_backup": "Backups of the DSM system configuration (settings, not your files).",
  "@synoscim": "Probably data of Synology's user account service (SCIM is a standard for sharing account details between apps).",
  // UGREEN
  "@thumbnail": "Previews of photos and videos made by UGOS.",
  "@exif": "Photo details read by UGOS, such as date, camera and location.",
  "@search": "The index UGOS uses for searching files.",
  "@filemanager": "Working data of the UGOS Files app.",
  "@version_explorer_cache": "Historical file versions and Btrfs snapshot cache data used by UGOS's Version Explorer.",
  "@ugvault": "Data of the UGREEN Vault app. It can stay behind after the app is removed.",
  "lost+found": "Where the file system puts pieces of files recovered after an error. Usually empty.",
};
function folderInfo(name, kind) {
  if (ENCRYPTED.test(name)) return "This name is encrypted. The size is right, but the real name can't be read from the encrypted copy on disk.";
  if (kind === "other") return "Space the volume reports as used that isn't explained by files or by any single snapshot: file system overhead, data shared between snapshots, and folders that were skipped.";
  const known = FOLDER_INFO[name.toLowerCase()];
  if (known) return known;
  const enc = /^@(.+)@$/.exec(name);
  return enc ? `The encrypted contents of the shared folder "${enc[1]}". Names inside it can't be read here.` : "";
}
/* a small "i" when the folder's purpose is known */
function infoMark(name, kind) {
  const info = folderInfo(name, kind);
  return info ? `<button class="info" data-info="${esc(info)}" aria-label="${esc(info)}">i</button>` : "";
}
const folderName = (name, kind) => esc(nice(name)) + infoMark(name, kind);

const multi = () => S.systems.length > 1;
const sysName = () => (S.systems.find((s) => s.id === S.sys) || {}).name || "";
/* path on a given system: linked ones are reached through this server */
const sysPath = (sys, path) => (sys ? path.replace("/api/", `/api/peer/${sys}/`) : path);

class Stale extends Error {}
/* Calls the selected system. An answer that arrives after the user moved on is
   dropped, so a slow NAS can't overwrite the page. bg = not tied to the open view. */
async function api(path, { bg, ...opts } = {}) {
  const { sys, seq } = S;
  try { return await request(sysPath(sys, path), opts); } finally {
    if (S.sys !== sys || (!bg && S.seq !== seq)) throw new Stale(); // eslint-disable-line no-unsafe-finally
  }
}
async function request(path, opts) {
  const r = await fetch(path, opts);
  if (!r.ok) {
    let msg = r.statusText;
    try { msg = (await r.json()).detail || msg; } catch (_) { /* ignore */ }
    throw new Error(msg);
  }
  return r.json();
}
const withScan = (p) => p + (p.includes("?") ? "&" : "?") + (S.scan ? "scan=" + S.scan : "");

/* ---------- tooltip ---------- */
function showTip(e, html) { tip.innerHTML = html; tip.hidden = false; moveTip(e); }
function moveTip(e) {
  // Above the pointer, because the pointer itself (which can be large) covers what is
  // below and to the right of its tip. Without room above, well to one side.
  const w = tip.offsetWidth, h = tip.offsetHeight, above = e.clientY - h - 12;
  let x = e.clientX - 12;
  if (above < 8) x = e.clientX + 72 + w <= innerWidth - 8 ? e.clientX + 72 : e.clientX - w - 16;
  tip.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + "px";
  tip.style.top = Math.max(8, above) + "px";
}
function hideTip() { tip.hidden = true; }
/* info marks: shown when the mouse is on the folder's name, or on focus or tap */
document.addEventListener("mouseover", (e) => {
  const mark = e.target.closest?.(".hasinfo")?.querySelector("[data-info]");
  if (mark) showTip(e, esc(mark.dataset.info));
});
document.addEventListener("mousemove", (e) => { if (!tip.hidden && e.target.closest?.(".hasinfo")?.querySelector("[data-info]")) moveTip(e); });
document.addEventListener("mouseout", (e) => {
  const box = e.target.closest?.(".hasinfo");
  if (box && !box.contains(e.relatedTarget)) hideTip();
});
document.addEventListener("focusin", (e) => {
  if (!e.target.matches("[data-info]")) return;
  const q = e.target.getBoundingClientRect();
  showTip({ clientX: q.left, clientY: q.top }, esc(e.target.dataset.info));
});
document.addEventListener("focusout", (e) => { if (e.target.matches("[data-info]")) hideTip(); });
document.addEventListener("click", (e) => { // a tap on the mark explains; it doesn't open the folder
  if (e.target.matches("[data-info]")) { e.stopPropagation(); showTip(e, esc(e.target.dataset.info)); }
}, true);

/* ---------- pie ---------- */
/* How much of the circle each share gets. When one folder dwarfs the rest, sizes are
   compressed (raised to a power below 1): the big slice shrinks most, and the small ones
   grow but stay in order with visibly different sizes. Evenly sized folders stay to scale. */
const GOOD_SLICE = 0.02, MIN_SLICE = 0.012, MIN_POWER = 0.35;
function sliceSizes(fracs) {
  const at = (p) => {
    const v = fracs.map((f) => (f > 0 ? f ** p : 0));
    const t = v.reduce((x, y) => x + y, 0);
    return v.map((x) => x / t);
  };
  const smallest = (v) => Math.min(...v.filter((x) => x > 0));
  let p = 1, out = at(1);
  while (smallest(out) < GOOD_SLICE && p > MIN_POWER) { p = Math.max(MIN_POWER, p - 0.05); out = at(p); }
  // Next to nothing (a few KB beside terabytes): still draw a sliver.
  const raised = out.map((x) => (x > 0 ? Math.max(x, MIN_SLICE) : 0));
  const t = raised.reduce((x, y) => x + y, 0);
  return raised.map((x) => x / t);
}
function pie(rows, { colorOf, onClick, label, scope = document } = {}) {
  const total = rows.reduce((a, r) => a + Math.max(0, r.size), 0);
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "-1 -1 2 2");
  svg.style.transform = "rotate(-90deg)";
  if (!total) {
    const c = document.createElementNS(NS, "circle");
    c.setAttribute("r", "1"); c.setAttribute("fill", "var(--panel-2)");
    svg.appendChild(c);
    return svg;
  }
  const fracs = rows.map((r) => Math.max(0, r.size) / total);
  const shown = sliceSizes(fracs);
  if (shown.some((v, i) => v > fracs[i] + 0.001)) svg.dataset.enlarged = "1";
  let a = 0;
  rows.forEach((r, i) => {
    const frac = fracs[i];
    if (frac <= 0) return;
    const whole = shown[i] >= 0.9999;
    const el = document.createElementNS(NS, whole ? "circle" : "path");
    if (whole) el.setAttribute("r", "1");
    else {
      const a2 = a + shown[i] * 2 * Math.PI;
      const [x1, y1, x2, y2] = [Math.cos(a), Math.sin(a), Math.cos(a2), Math.sin(a2)];
      el.setAttribute("d", `M0 0L${x1} ${y1}A1 1 0 ${shown[i] > 0.5 ? 1 : 0} 1 ${x2} ${y2}Z`);
      a = a2;
    }
    el.setAttribute("fill", colorOf(r, i));
    el.dataset.i = i;
    el.addEventListener("mouseenter", (e) => {
      svg.classList.add("hovering"); el.classList.add("hot");
      scope.querySelectorAll(`tr[data-i="${i}"]`).forEach((t) => t.classList.add("hot"));
      showTip(e, `<b>${esc(label ? label(r) : nice(r.name))}</b><br>${bytes(r.size)} · ${frac < 0.001 ? "under 0.1" : (frac * 100).toFixed(1)}%`);
    });
    el.addEventListener("mousemove", moveTip);
    el.addEventListener("mouseleave", () => {
      svg.classList.remove("hovering"); el.classList.remove("hot");
      document.querySelectorAll("tr.hot").forEach((t) => t.classList.remove("hot"));
      hideTip();
    });
    if (onClick) el.addEventListener("click", () => { hideTip(); onClick(r); });
    svg.appendChild(el);
  });
  return svg;
}

/* group anything past 10 slices into "Others" for the chart only */
function pieRows(rows) {
  const pos = rows.filter((r) => r.size > 0);
  if (pos.length <= 11) return pos;
  const head = pos.slice(0, 10);
  const rest = pos.slice(10).reduce((a, r) => a + r.size, 0);
  return [...head, { name: `Others (${pos.length - 10})`, size: rest, _others: true }];
}

function sortRows(rows) {
  const { key, desc } = S.sort;
  return [...rows].sort((x, y) => {
    const a = x[key] ?? -Infinity, b = y[key] ?? -Infinity;
    const c = typeof a === "string" ? a.localeCompare(b) : a - b;
    return desc ? -c : c;
  });
}
function sortHeader(cols) {
  return "<tr>" + cols.map(([key, label, cls]) => {
    const arrow = S.sort.key === key ? (S.sort.desc ? " ↓" : " ↑") : "";
    return `<th class="${cls || ""}" data-sort="${key}">${label}${arrow}</th>`;
  }).join("") + "</tr>";
}
function bindSort(root, rerender) {
  root.querySelectorAll("th[data-sort]").forEach((th) => th.addEventListener("click", () => {
    const k = th.dataset.sort;
    S.sort = { key: k, desc: S.sort.key === k ? !S.sort.desc : k !== "name" };
    rerender();
  }));
}

/* ---------- views ---------- */
const VIEWS = {};

function volumeCards(d, sys) {
  return d.volumes.map((v) => {
    const other = Math.max(0, v.used - v.files_size - v.snapshot_size);
    const pct = (x) => (100 * x / v.total).toFixed(2) + "%";
    return `<div class="card volcard" role="button" tabindex="0" data-sys="${sys}" data-vol="${esc(v.path)}" title="Open usage for ${esc(v.label)}">
      <h3>${esc(v.label)} <span class="linkbtn">Open usage →</span></h3><div class="pad">
      <div class="big">${bytes(v.used)} <span class="muted" style="font-size:14px;font-weight:400">used of ${bytes(v.total)} (${(100 * v.used / v.total).toFixed(0)}%)</span></div>
      <div class="capbar">
        <span style="width:${pct(v.files_size)};background:#1a7fe0" title="Files"></span>
        <span style="width:${pct(v.snapshot_size)};background:#f7941d" title="Snapshots"></span>
        <span style="width:${pct(other)};background:#9aa5b1" title="Other"></span>
      </div>
      <div class="legend">
        <span><i class="sw" style="background:#1a7fe0"></i>Files <b>${bytes(v.files_size)}</b></span>
        <span><i class="sw" style="background:#f7941d"></i>Snapshots <b>${bytes(v.snapshot_size)}</b></span>
        <span><i class="sw" style="background:#9aa5b1"></i>Other <b>${bytes(other)}</b></span>
        <span><i class="sw" style="background:var(--panel-2);border:1px solid var(--line)"></i>Free <b>${bytes(v.free)}</b></span>
      </div></div></div>`;
  }).join("");
}
function bindVolumeCards(root) {
  root.querySelectorAll(".volcard").forEach((c) => {
    const open = () => openSystem(+c.dataset.sys, "usage", { dir: null, vol: c.dataset.vol });
    c.addEventListener("click", open);
    c.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
  });
}

VIEWS.overview = async () => {
  if (!multi()) {
    const d = await api(withScan("/api/overview"));
    main.innerHTML = `<div class="grid">${volumeCards(d, S.sys)}</div>` + overviewDetails(d);
    bindVolumeCards(main);
    bindOverviewDetails();
    return;
  }
  // Every system's volumes, then the details of the selected one. Each part fills
  // in when its system answers, so one that is switched off doesn't hold up the rest.
  main.innerHTML = S.systems.map((s) => `<section class="sysblock" data-sys="${s.id}">
      <h2>${esc(s.name)} <span class="muted"></span></h2><div class="sysbody muted">Loading…</div></section>`).join("")
    + '<div id="details"></div>';
  const { seq } = S;
  await Promise.all(S.systems.map(async (s) => {
    const own = s.id === S.sys;
    const block = main.querySelector(`.sysblock[data-sys="${s.id}"]`);
    const body = block.querySelector(".sysbody");
    try {
      const d = await request(sysPath(s.id, own ? withScan("/api/overview") : "/api/overview"));
      if (S.seq !== seq) return;
      block.querySelector("h2 span").textContent = `${own && S.scan !== latestDone() ? "report from" : "scanned"} ${ago(d.scan.started)}`;
      body.className = "sysbody grid";
      body.innerHTML = volumeCards(d, s.id);
      bindVolumeCards(body);
      if (own) {
        $("#details").innerHTML = `<h2 class="dethead">${esc(s.name)} details</h2>` + overviewDetails(d);
        bindOverviewDetails();
      }
    } catch (e) {
      if (S.seq === seq) { body.className = "sysbody note"; body.textContent = e.message; }
    }
  }));
};

function overviewDetails(d) {
  const sc = d.scan;
  const max = Math.max(1, ...d.top.map((t) => t.size));
  const top = d.top.slice(0, 10).map((t, i) => `
    <div class="rowbar" data-id="${t.id}" data-kind="${t.kind}">
      <span class="lbl hasinfo">${folderName(t.name, t.kind)} <span class="muted">· ${esc(t.volume)}</span></span>
      <span class="val">${bytes(t.size)}</span>
      <span class="bar"><span style="width:${(100 * t.size / max).toFixed(1)}%;background:${KIND_COLOR[t.kind] || COLORS[i % 10]}"></span></span>
    </div>`).join("");
  // Folders nested inside encrypted ones look the same once their names are hidden: keep the outermost.
  const seen = new Set();
  const changes = d.growth.slice().sort((x, y) => x.path.length - y.path.length).filter((g) => {
    const key = nicePath(g.path).join("/") + "|" + g.delta;
    return !g.path.split("/").some((n) => ENCRYPTED.test(n)) || (!seen.has(key) && seen.add(key));
  }).sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));
  const growth = changes.length ? `<table class="changes"><tbody>${changes.map((g) => {
      const before = g.size - g.delta, up = g.delta > 0;
      const pct = before > 0 ? 100 * Math.abs(g.delta) / before : null;
      const share = pct == null ? "new" : (pct >= 1000 ? "over 1000" : pct < 0.1 ? "under 0.1" : (up ? "+" : "-") + pct.toFixed(pct < 10 ? 1 : 0)) + "%";
      const path = nicePath(g.path).slice(1).join(" / ");
      return `<tr class="drill" data-id="${g.id}">
        <td class="${up ? "up" : "down"} arrow" aria-label="${up ? "grew" : "shrank"}">${up ? "▲" : "▼"}</td>
        <td class="folder"><div class="hasinfo" title="${infoMark(g.name) ? "" : esc(path)}">${esc(path)}${infoMark(g.name)}</div>
          <small class="muted">${bytes(before)} → ${bytes(g.size)}${d.volumes.length > 1 ? " · " + esc(g.volume) : ""}</small></td>
        <td class="num ${up ? "up" : "down"}">${up ? "+" : "-"}${bytes(Math.abs(g.delta))}<br><small>${share}</small></td></tr>`;
    }).join("")}</tbody></table>`
    : `<div class="pad muted">${d.previous ? "No folders changed by more than a few KB." : "Shows up after the second scan."}</div>`;
  const snapNote = sc.snapshot_method === "qgroup" ? "Btrfs quota groups (exact)"
    : sc.snapshot_method === "du" ? "btrfs filesystem du (exact, slower)"
    : sc.snapshot_method === "mixed" ? "quota groups + filesystem du" : "not measured";
  return `
    <div class="grid" style="margin-top:16px">
      <div class="card"><h3>Largest shared folders <button class="linkbtn" data-go="usage">Open Usage →</button></h3><div class="pad">${top || '<span class="muted">No data</span>'}</div></div>
      <div class="card"><h3>Biggest changes since previous scan</h3>${growth}</div>
      <div class="card"><h3>This report</h3><div class="pad"><dl class="kv">
        <dt>Scanned</dt><dd>${date(sc.started)} (${ago(sc.started)})</dd>
        <dt>Took</dt><dd>${Math.max(1, Math.round((sc.finished - sc.started) / 60))} min</dd>
        <dt>Files</dt><dd>${num(sc.total_files)} · ${bytes(sc.total_size)}</dd>
        <dt>Duplicates</dt><dd>${num(d.duplicates.groups)} groups · <b>${bytes(d.duplicates.wasted)}</b> reclaimable
          <button class="linkbtn" data-go="dups">View →</button></dd>
        <dt>Snapshots</dt><dd>${snapNote}</dd>
        <dt>Access times</dt><dd>${esc(sc.atime_mode || "unknown")}</dd>
        <dt>Unreadable</dt><dd>${num(sc.errors)} items</dd>
        <dt>Next scan</dt><dd>${S.status && S.status.next_run ? date(S.status.next_run) : "manual only"}</dd>
      </dl></div></div>
    </div>`;
}
function bindOverviewDetails() {
  main.querySelectorAll(".rowbar, tr[data-id]").forEach((el) => el.addEventListener("click", () => {
    const k = el.dataset.kind;
    if (k === "other" || k === "files") return;
    go("usage", { dir: +el.dataset.id });
  }));
  main.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); go(b.dataset.go, b.dataset.go === "usage" ? { dir: null } : {}); }));
}

/* rows split per volume, in volume order: [{ vol, label, rows }] */
function byVolume(rows, volOf, labelOf) {
  const groups = new Map();
  rows.forEach((r) => {
    const vol = volOf(r);
    if (!groups.has(vol)) groups.set(vol, { vol, label: labelOf(r), rows: [] });
    groups.get(vol).rows.push(r);
  });
  return [...groups.values()].sort((x, y) => !x.vol - !y.vol || x.label.localeCompare(y.label, undefined, { numeric: true }));
}
const sum = (rows, key) => rows.reduce((a, r) => a + (r[key] || 0), 0);

/* ---------- volume tiles: side by side or stacked, in any order ---------- */
function loadPref(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch (_) { return fallback; }
}
function savePref(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch (_) { /* ignore */ } }
S.hideEmpty = loadPref("ss-hide-empty", false) === true;
const TILES = { dir: loadPref("ss-tiles", "cols") === "rows" ? "rows" : "cols" }; // cols = side by side
const orderKey = () => "ss-tile-order-" + S.sys;

/* sort groups in place into the order the user left them in; new volumes go last */
function orderTiles(groups) {
  const saved = loadPref(orderKey(), []);
  const at = (g) => { const i = Array.isArray(saved) ? saved.indexOf(g.vol) : -1; return i < 0 ? Infinity : i; };
  const rank = new Map(groups.map((g) => [g, at(g)]));
  groups.sort((x, y) => (rank.get(x) === rank.get(y) ? 0 : rank.get(x) - rank.get(y)));
}
function tileButtons(groups) {
  if (groups.length < 2) return "";
  const btn = (dir, label, icon) => `<button data-tiles="${dir}" aria-pressed="${TILES.dir === dir}" title="${label}" aria-label="${label}">
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5">${icon}</svg></button>`;
  return `<div class="segmented tilebtns" role="group" aria-label="Volume layout">
    ${btn("cols", "Side by side", '<rect x="1.5" y="2.5" width="5.5" height="11" rx="1"/><rect x="9" y="2.5" width="5.5" height="11" rx="1"/>')}
    ${btn("rows", "Stacked", '<rect x="1.5" y="1.5" width="13" height="5.5" rx="1"/><rect x="1.5" y="9" width="13" height="5.5" rx="1"/>')}</div>`;
}
function bindTiles(groups, rerender) {
  if (groups.length < 2) return;
  const setDir = (dir) => { TILES.dir = dir; savePref("ss-tiles", dir); };
  const move = (from, to) => { // to = position among the groups before the move
    const [g] = groups.splice(from, 1);
    groups.splice(to > from ? to - 1 : to, 0, g);
    savePref(orderKey(), groups.map((x) => x.vol));
  };
  main.querySelectorAll("[data-tiles]").forEach((b) => b.addEventListener("click", () => { setDir(b.dataset.tiles); rerender(); }));
  main.querySelectorAll("[data-move]").forEach((b) => b.addEventListener("click", () => {
    const i = +b.closest(".volblock").dataset.g;
    move(i, i - 1);
    rerender();
  }));
  // Drop a tile on the left/right edge of another to put them side by side, on
  // its top/bottom edge to stack them.
  let from = null;
  const tiles = main.querySelectorAll(".volblock");
  const clear = () => tiles.forEach((t) => { delete t.dataset.drop; });
  const edge = (e, t) => {
    const q = t.getBoundingClientRect();
    const x = (e.clientX - q.left) / q.width, y = (e.clientY - q.top) / q.height;
    return [["left", x], ["right", 1 - x], ["top", y], ["bottom", 1 - y]].sort((m, n) => m[1] - n[1])[0][0];
  };
  tiles.forEach((t) => {
    const i = +t.dataset.g, head = t.querySelector("h2");
    head.addEventListener("dragstart", (e) => {
      from = i;
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", groups[i].label);
      e.dataTransfer.setDragImage(t, 20, 20);
      t.classList.add("dragging");
    });
    head.addEventListener("dragend", () => { from = null; t.classList.remove("dragging"); clear(); });
    t.addEventListener("dragover", (e) => {
      if (from == null || from === i) return;
      e.preventDefault();
      const side = edge(e, t);
      if (t.dataset.drop !== side) { clear(); t.dataset.drop = side; }
    });
    t.addEventListener("dragleave", (e) => { if (!t.contains(e.relatedTarget)) delete t.dataset.drop; });
    t.addEventListener("drop", (e) => {
      if (from == null || from === i) return;
      e.preventDefault();
      const side = edge(e, t);
      setDir(side === "left" || side === "right" ? "cols" : "rows");
      move(from, side === "left" || side === "top" ? i : i + 1);
      rerender();
    });
  });
}

/* one pie + table per group; table(group) returns the table's HTML */
function splitBlocks(groups, table, { heading, sub, foot = "", note = "" }) {
  const tiled = groups.length > 1;
  const html = groups.map((g, i) => `<section class="volblock" data-g="${i}">
      ${heading ? `<h2 ${tiled ? 'draggable="true" title="Drag to move this volume"' : ""}>${tiled ? '<span class="grip" aria-hidden="true">⠿</span>' : ""}${heading(g)} <span class="muted sub">${(sub && sub(g)) || bytes(sum(g.rows, "size"))}</span>
        ${tiled && i ? `<button class="linkbtn" data-move title="Move ${esc(g.label)} before ${esc(groups[i - 1].label)}">${TILES.dir === "cols" ? "← Move left" : "↑ Move up"}</button>` : ""}</h2>` : ""}
      <div class="split">
        <div class="piebox"><div class="pie"></div>
          <div class="pietotal"><b>${bytes(sum(g.rows, "size"))}</b>${num(sum(g.rows, "files"))} files${foot}</div></div>
        <div class="card"><table>${table(g)}</table>${note}</div>
      </div></section>`).join("");
  return tiled ? `<div class="voltiles ${TILES.dir}" style="--n:${groups.length}">${html}</div>` : html;
}
function drawPies(groups, colorOf, onClick) {
  main.querySelectorAll(".volblock").forEach((el) => {
    const svg = pie(groups[+el.dataset.g].chart, { colorOf, onClick, scope: el });
    el.querySelector(".pie").appendChild(svg);
    if (svg.dataset.enlarged) {
      el.querySelector(".pietotal").insertAdjacentHTML("beforeend",
        '<small title="Hover over a slice for its real share">Not to scale: small slices enlarged</small>');
    }
  });
}

VIEWS.usage = async () => {
  const d = await api(withScan("/api/usage" + (S.dir ? "?id=" + S.dir : "")));
  const atRoot = d.node.kind === "root";
  const volOf = (r) => r.path.split("/")[0];
  let groups = atRoot ? byVolume(d.children, volOf, (r) => r.volume) : [{ rows: d.children }];
  if (atRoot && S.vol) groups = groups.filter((g) => g.vol === S.vol);
  groups.forEach((g) => { g.chart = pieRows(g.rows); });
  const isEmpty = (r) => (r.kind === "share" || r.kind === "dir") && !r.files && !r.size;
  const empties = sum(d.children.filter((r) => !atRoot || !S.vol || volOf(r) === S.vol).map((r) => ({ n: isEmpty(r) ? 1 : 0 })), "n");
  const space = (vol) => (d.volumes || []).find((v) => v.path === vol);
  const here = atRoot ? null : space(volOf(d.node));
  // Volumes aren't folders in the report, so their breadcrumb is added here.
  const trail = d.crumbs.map((c) => ({ ...c, vol: "" }));
  if (!atRoot) trail.splice(1, 0, { id: null, vol: volOf(d.node), name: d.node.volume });
  else if (S.vol) trail.push({ id: null, vol: S.vol, name: groups.length ? groups[0].label : S.vol });
  trail[0].id = null;
  const crumbs = trail.map((c, i) => (i < trail.length - 1
    ? `<a data-id="${c.id ?? ""}" data-vol="${esc(c.vol)}">${esc(nice(c.name))}</a><span class="sep">›</span>` : `<span class="hasinfo">${folderName(c.name)}</span>`)).join("");
  const kids = groups.flatMap((g) => g.rows);
  const colorOf = (r, i) => (r._others ? "#7a8a9c" : KIND_COLOR[r.kind] || COLORS[i % 10]);
  const snapNote = kids.some((k) => k.kind === "snapshots-unmeasured")
    ? '<div class="note">Snapshot folders were found but could not be measured. Make sure the container runs privileged and btrfs-progs can read the volume.</div>'
    : (kids.some((k) => k.kind === "snapshots") || d.node.kind === "snapshots")
      ? '<div class="note">Snapshot sizes are <b>exclusive</b> space: what you would get back by deleting that snapshot. Data shared only between several snapshots is counted in "Unaccounted".</div>' : "";

  const table = (g) => `
    <thead>${sortHeader([["name", "Folder"], ["files", "File Count", "num"], ["size", "Size", "num"], ["delta", "Change", "num"]])}</thead>
    <tbody>${sortRows(S.hideEmpty ? g.rows.filter((r) => !isEmpty(r)) : g.rows).map((r) => {
      const ci = g.chart.indexOf(r);
      const col = ci >= 0 ? colorOf(r, ci) : (KIND_COLOR[r.kind] || "#7a8a9c");
      const tag = r.kind === "snapshots" || r.kind === "snapshots-unmeasured" ? '<span class="kindtag">snapshots</span>'
        : r.kind === "snapshot" ? '<span class="kindtag">exclusive</span>'
        : r.kind === "other" ? '<span class="kindtag">metadata / shared</span>' : "";
      return `<tr class="${r.drill ? "drill" : ""}" data-i="${ci}" data-id="${r.id ?? ""}" data-drill="${r.drill ? 1 : ""}">
        <td class="name"><span class="hasinfo"><i class="sw" style="background:${col}"></i>${folderName(r.name, r.kind)}</span>${tag}</td>
        <td class="num">${r.kind === "snapshot" || r.kind === "other" ? "—" : num(r.files)}</td>
        <td class="num">${bytes(r.size)}</td><td class="num">${delta(r.delta)}</td></tr>`;
    }).join("") || '<tr><td colspan="4" class="muted">${g.rows.length ? "Only empty folders here" : "Empty folder"}</td></tr>'}</tbody>`;

  orderTiles(groups);
  const render = () => {
    main.innerHTML = `
      <div class="toolbar">
        <div class="crumbs">${crumbs}</div>
        ${tileButtons(groups)}
        ${empties ? `<button class="btn" id="emptybtn" aria-pressed="${S.hideEmpty}">${S.hideEmpty ? "Show" : "Hide"} ${num(empties)} empty folder${empties === 1 ? "" : "s"}</button>` : ""}
        ${d.node.path ? `<button class="btn" id="trendbtn">Growth history</button>` : ""}
      </div>
      ${snapNote}
      ${splitBlocks(groups, table, {
        heading: atRoot && ((g) => (S.vol ? esc(g.label) : `<a data-id="" data-vol="${esc(g.vol)}">${esc(g.label)}</a>`)),
        sub: (g) => { const v = space(g.vol); return v ? `${bytes(v.used)} used · <b>${bytes(v.free)} free</b> of ${bytes(v.total)}` : ""; },
        foot: here ? `<div>${bytes(here.free)} free on ${esc(here.label)}</div>` : "",
      }) || '<div class="empty">This volume is not in this report.</div>'}`;
    bindTiles(groups, render);
    drawPies(groups, colorOf, (r) => { if (r.drill) go("usage", { dir: r.id }); });
    main.querySelectorAll("a[data-vol]").forEach((a) => a.addEventListener("click", () =>
      go("usage", { dir: +a.dataset.id || null, vol: a.dataset.vol })));
    main.querySelectorAll("tr[data-drill='1']").forEach((tr) => tr.addEventListener("click", () => go("usage", { dir: +tr.dataset.id })));
    const tb = $("#trendbtn");
    if (tb) tb.addEventListener("click", () => go("history", { histPath: d.node.path }));
    const eb = $("#emptybtn");
    if (eb) eb.addEventListener("click", () => { S.hideEmpty = !S.hideEmpty; savePref("ss-hide-empty", S.hideEmpty); render(); });
    bindSort(main, render);
  };
  render();
};

async function shareSelect() {
  const shares = await api(withScan("/api/shares"));
  return `<select id="sharesel"><option value="">All shares</option>${shares.map((s) =>
    `<option ${s === S.share ? "selected" : ""} value="${esc(s)}">${esc(s)}</option>`).join("")}</select>`;
}
function bindShareSelect(rerender) {
  const sel = $("#sharesel");
  if (sel) sel.addEventListener("change", () => { S.share = sel.value; rerender(); });
}

VIEWS.types = async () => {
  const share = S.share ? "&share=" + encodeURIComponent(S.share) : "";
  const cat = S.typeCat ? "&category=" + encodeURIComponent(S.typeCat) : "";
  const [d, sel] = await Promise.all([api(withScan("/api/filetypes?x=1" + share + cat)), shareSelect()]);
  const labels = Object.fromEntries(d.volumes.map((v) => [v.path, v.label]));
  const groups = byVolume(d.rows, (r) => r.volume, (r) => labels[r.volume] || "Not split by volume");
  if (!groups.length) groups.push({ vol: "", label: "", rows: [] });
  groups.forEach((g) => { g.chart = pieRows(g.rows); });
  const colorOf = (r, i) => (r._others ? "#7a8a9c" : (!S.typeCat && TYPE_COLOR[r.name]) || COLORS[i % 10]);
  const table = (g) => `
    <thead>${sortHeader([["name", S.typeCat ? "Extension" : "File Type"], ["files", "File Count", "num"], ["size", "Size", "num"]])}</thead>
    <tbody>${sortRows(g.rows).map((r) => {
      const ci = g.chart.indexOf(r);
      return `<tr class="${S.typeCat ? "" : "drill"}" data-i="${ci}" data-name="${esc(r.name)}">
        <td class="name"><i class="sw" style="background:${ci >= 0 ? colorOf(r, ci) : "#7a8a9c"}"></i>${esc(!S.typeCat || r.name === "(no extension)" ? r.name : "." + r.name)}</td>
        <td class="num">${num(r.files)}</td><td class="num">${bytes(r.size)}</td></tr>`;
    }).join("") || '<tr><td colspan="3" class="muted">No files</td></tr>'}</tbody>`;
  const oldNote = groups.some((g) => !g.vol && g.rows.length)
    ? '<div class="note">This report was made before file types were stored per volume. "Not split by volume" holds folders whose name exists on more than one volume. New scans split everything.</div>' : "";
  orderTiles(groups);
  const render = () => {
    main.innerHTML = `
      <div class="toolbar">
        <div class="crumbs">${S.typeCat ? `<a id="alltypes">All file types</a><span class="sep">›</span><span>${esc(S.typeCat)}</span>` : "<span>All file types</span>"}</div>
        ${tileButtons(groups)}
        ${sel}
      </div>
      ${oldNote}
      ${splitBlocks(groups, table, {
        heading: (g) => esc(g.label),
        note: S.typeCat ? "" : '<div class="pad muted" style="font-size:12px">Click a file type to see its extensions.</div>',
      })}`;
    bindTiles(groups, render);
    drawPies(groups, colorOf, (r) => { if (!S.typeCat && !r._others) { S.typeCat = r.name; route(); } });
    if (!S.typeCat) main.querySelectorAll("tr[data-name]").forEach((tr) => tr.addEventListener("click", () => { S.typeCat = tr.dataset.name; route(); }));
    const at = $("#alltypes");
    if (at) at.addEventListener("click", () => { S.typeCat = ""; route(); });
    bindShareSelect(() => route());
    bindSort(main, render);
  };
  render();
};

const FILE_VIEWS = {
  largest: { title: "Largest files", col: "size", note: "" },
  accessed: { title: "Least recently accessed", col: "atime", note: "accessed" },
  newest: { title: "Most recently modified", col: "mtime", note: "" },
  oldest: { title: "Oldest modified", col: "mtime", note: "" },
};
async function fileView(kind) {
  const cats = ["", "Videos", "Pictures", "Documents", "Audio", "Disk Image files", "Zipped files", "Executable files", "Web pages", "Database files", "Other"];
  const params = `/api/files?kind=${kind}&limit=500` + (S.share ? "&share=" + encodeURIComponent(S.share) : "") +
    (S.category ? "&category=" + encodeURIComponent(S.category) : "");
  const [rows, sel] = await Promise.all([api(withScan(params)), shareSelect()]);
  const sc = S.scans.find((s) => s.id === S.scan) || {};
  let note = "";
  if (kind === "accessed") {
    note = sc.atime_mode === "noatime"
      ? '<div class="note">This volume is mounted with <b>noatime</b>, so access times are not recorded. These dates are usually the time each file was created or copied to the NAS.</div>'
      : '<div class="note">Access times are updated at most once a day (relatime), and the scan itself never changes them. Files under 100 KB are left out.</div>';
  } else if (kind !== "largest") {
    note = '<div class="note">Files under 100 KB are left out so logs and thumbnails don\'t crowd the list.</div>';
  }
  const timeCol = kind === "accessed" ? ["atime", "Last accessed"] : ["mtime", "Modified"];
  const render = () => {
    const sorted = kind === "largest" || S.sort.key !== "size" ? sortRows(rows) : rows;
    main.innerHTML = `
      <div class="toolbar">
        <div class="crumbs"><span>${FILE_VIEWS[kind].title} <span class="muted">· top ${rows.length}</span></span></div>
        ${sel}
        <select id="catsel">${cats.map((c) => `<option ${c === S.category ? "selected" : ""} value="${esc(c)}">${c || "All file types"}</option>`).join("")}</select>
      </div>${note}
      <div class="card"><table>
        <thead>${sortHeader([["path", "File"], ["share", "Share"], ["category", "Type"], ["size", "Size", "num"], timeCol])}</thead>
        <tbody>${sorted.map((r) => `<tr><td class="path">${esc(nasPath(r.path))}</td><td>${esc(r.share)}</td>
          <td>${esc(r.category)}</td><td class="num">${bytes(r.size)}</td><td>${date(r[timeCol[0]], false)}</td></tr>`).join("")
          || '<tr><td colspan="5" class="muted">No files</td></tr>'}</tbody></table></div>`;
    bindShareSelect(() => route());
    const cs = $("#catsel");
    cs.addEventListener("change", () => { S.category = cs.value; route(); });
    bindSort(main, render);
  };
  render();
}
VIEWS.largest = () => { S.sort = S.sort.key === "size" || S.sort.key === "path" ? S.sort : { key: "size", desc: true }; return fileView("largest"); };
VIEWS.accessed = () => { S.sort = { key: "atime", desc: false }; return fileView("accessed"); };
VIEWS.newest = () => { S.sort = { key: "mtime", desc: true }; return fileView("newest"); };
VIEWS.oldest = () => { S.sort = { key: "mtime", desc: false }; return fileView("oldest"); };

VIEWS.dups = async () => {
  const [d, sel] = await Promise.all([
    api(withScan("/api/duplicates?limit=500" + (S.share ? "&share=" + encodeURIComponent(S.share) : ""))), shareSelect()]);
  const fname = (p) => nice(p.split("/").pop());
  main.innerHTML = `
    <div class="toolbar"><div class="crumbs"><span>Duplicate files</span></div>${sel}</div>
    <div class="stat">
      <div><span class="muted">Duplicate groups</span><b>${num(d.total.groups)}</b></div>
      <div><span class="muted">Reclaimable space</span><b>${bytes(d.total.wasted)}</b></div>
    </div>
    <div class="note">Matched by size and full content hash; hardlinked copies (such as torrents and their imported movies) are one file and are not listed. Sorted by space you'd get back. StorageScope never deletes anything.</div>
    ${d.groups.map((g) => `
      <details class="dupgroup card">
        <summary><span class="fname">${esc(fname(g.files[0].path))}</span>
          <span class="muted">${g.count} copies × ${bytes(g.size)}</span>
          <span class="up">${bytes(g.wasted)} reclaimable</span></summary>
        <ul>${g.files.map((f) => `<li>${esc(nasPath(f.path))} <span class="muted">· ${esc(f.share)} · modified ${date(f.mtime, false)}</span></li>`).join("")}</ul>
      </details>`).join("") || '<div class="empty">No duplicates found 🎉</div>'}`;
  bindShareSelect(() => route());
};

VIEWS.history = async () => {
  let series, scans, title;
  if (S.histPath) {
    const pts = await api("/api/history?path=" + encodeURIComponent(S.histPath));
    scans = pts.map((p) => ({ id: p.scan_id, started: p.started }));
    series = [{ name: nicePath(S.histPath).slice(1).join(" / ") || "All shares", points: pts.map((p) => p.size) }];
    title = nasPath(S.histPath);
  } else {
    const d = await api("/api/history/top");
    scans = d.scans;
    series = d.series;
    title = "Largest shared folders";
  }
  main.innerHTML = `
    <div class="toolbar"><div class="crumbs">${S.histPath ? `<a id="histall">All shares</a><span class="sep">›</span>` : ""}<span>${esc(title)}</span></div></div>
    <div class="card chart"><div class="pad" id="chart"></div></div>
    <div class="card" style="margin-top:16px"><table id="histtable"></table></div>`;
  const ha = $("#histall");
  if (ha) ha.addEventListener("click", () => go("history", { histPath: "" }));
  if (scans.length < 2) {
    $("#chart").innerHTML = '<div class="empty">The trend appears after two or more scans.</div>';
  } else {
    $("#chart").appendChild(lineChart(scans, series));
  }
  const last = (s) => [...s.points].reverse().find((v) => v != null);
  const first = (s) => s.points.find((v) => v != null);
  $("#histtable").innerHTML = `<thead><tr><th>Folder</th><th class="num">First scan</th><th class="num">Latest</th><th class="num">Change</th></tr></thead>
    <tbody>${series.map((s, i) => `<tr${s.path ? ` class="drill" data-path="${esc(s.path)}"` : ""}><td><i class="sw" style="background:${COLORS[i % 10]}"></i>${esc(s.name)}</td>
    <td class="num">${bytes(first(s))}</td><td class="num">${bytes(last(s))}</td><td class="num">${delta((last(s) ?? 0) - (first(s) ?? 0))}</td></tr>`).join("")}</tbody>`;
  main.querySelectorAll("tr[data-path]").forEach((tr) => tr.addEventListener("click", () => go("history", { histPath: tr.dataset.path })));
};

function lineChart(scans, series) {
  const NS = "http://www.w3.org/2000/svg";
  const W = 900, H = 320, L = 70, R = 16, T = 12, B = 30;
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("preserveAspectRatio", "none");
  const t0 = scans[0].started, t1 = scans[scans.length - 1].started || t0 + 1;
  const vmax = Math.max(1, ...series.flatMap((s) => s.points.filter((v) => v != null)));
  const x = (t) => L + (W - L - R) * (t - t0) / Math.max(1, t1 - t0);
  const y = (v) => T + (H - T - B) * (1 - v / vmax);
  let html = "";
  for (let g = 0; g <= 4; g++) {
    const v = vmax * g / 4, yy = y(v);
    html += `<line class="axis" x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}"/><text x="${L - 8}" y="${yy + 4}" text-anchor="end">${bytes(v)}</text>`;
  }
  const ticks = Math.min(8, scans.length);
  for (let k = 0; k < ticks; k++) {
    const s = scans[Math.round(k * (scans.length - 1) / Math.max(1, ticks - 1))];
    const anchor = k === 0 ? "start" : k === ticks - 1 ? "end" : "middle";
    html += `<text x="${x(s.started)}" y="${H - 8}" text-anchor="${anchor}">${new Date(s.started * 1000).toLocaleDateString([], { month: "short", day: "numeric" })}</text>`;
  }
  series.forEach((s, i) => {
    const pts = s.points.map((v, j) => (v == null ? null : [x(scans[j].started), y(v), v, scans[j].started])).filter(Boolean);
    if (!pts.length) return;
    html += `<polyline class="series" stroke="${COLORS[i % 10]}" points="${pts.map((p) => p[0] + "," + p[1]).join(" ")}"/>`;
    pts.forEach((p) => { html += `<circle class="dot" r="3.5" cx="${p[0]}" cy="${p[1]}" fill="${COLORS[i % 10]}" data-tip="${esc(s.name)}|${p[2]}|${p[3]}"/>`; });
  });
  svg.innerHTML = html;
  svg.querySelectorAll("circle[data-tip]").forEach((c) => {
    const [n, v, t] = c.dataset.tip.split("|");
    c.addEventListener("mouseenter", (e) => showTip(e, `<b>${esc(n)}</b><br>${bytes(+v)}<br>${date(+t)}`));
    c.addEventListener("mousemove", moveTip);
    c.addEventListener("mouseleave", hideTip);
  });
  return svg;
}

/* ---------- timeline ---------- */
const latestDone = () => S.scans.filter((s) => s.status === "done").slice(-1)[0]?.id ?? null;
function renderTimeline() {
  const el = $("#timeline");
  const scans = S.scans;
  if (!scans.length) { el.innerHTML = `<div class="tl-head">${S.error ? "" : "No scans yet"}</div>`; return; }
  const sel = scans.find((s) => s.id === S.scan);
  const t0 = scans[0].started, t1 = scans[scans.length - 1].started;
  const span = Math.max(1, t1 - t0);
  const minW = Math.max(600, scans.length * 26);
  const pos = (t) => (scans.length === 1 ? 50 : 2 + 96 * (t - t0) / span);
  let ticks = "";
  if (scans.length <= 20) {
    let lastDay = "";
    scans.forEach((s) => {
      const d = new Date(s.started * 1000);
      const day = d.toDateString();
      if (day === lastDay) return;
      lastDay = day;
      ticks += `<span class="tl-tick" style="left:${pos(s.started)}%">${d.toLocaleDateString([], { month: "short", day: "numeric" })}</span>`;
    });
  } else {
    const days = span / 86400;
    const step = days > 120 ? 30 : days > 40 ? 7 : days > 14 ? 2 : 1;
    const d = new Date(t0 * 1000); d.setHours(24, 0, 0, 0);
    for (; d.getTime() / 1000 <= t1; d.setDate(d.getDate() + step)) {
      const t = d.getTime() / 1000;
      const lbl = d.getDate() === 1 || step >= 30 ? d.toLocaleDateString([], { month: "short" }) + (step >= 30 ? "" : " 1") : d.getDate();
      ticks += `<span class="tl-tick" style="left:${pos(t)}%">${lbl}</span>`;
    }
  }
  el.innerHTML = `
    <div class="tl-head"><span>Reports${multi() ? " · " + esc(sysName()) : ""}</span><span>Viewing <b>${sel ? date(sel.started) : "—"}</b>${S.scan !== latestDone() ? ' · <button class="linkbtn" id="tllatest">Go to latest</button>' : ""}</span></div>
    <div class="tl-track"><div class="tl-inner" style="min-width:${minW}px">
      <div class="tl-line"></div>${ticks}
      ${scans.map((s) => `<button class="tl-dot ${s.status !== "done" ? "failed" : ""} ${s.id === S.scan ? "sel" : ""}" style="left:${pos(s.started)}%"
        data-id="${s.id}" data-status="${s.status}" title="${date(s.started)}${s.status !== "done" ? " (" + s.status + ")" : ""}"></button>`).join("")}
    </div></div>`;
  el.querySelectorAll(".tl-dot").forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.status !== "done") return;
    S.scan = +b.dataset.id; S.dir = null; route();
  }));
  const latest = $("#tllatest");
  if (latest) latest.addEventListener("click", () => { S.scan = latestDone(); S.dir = null; route(); });
  const track = el.querySelector(".tl-track");
  track.scrollLeft = track.scrollWidth;
}

/* ---------- scan status ---------- */
let pollTimer = null;
/* this page's version, plus the selected linked system's when it differs */
function showVersion(st) {
  const el = $("#version"), { version, build } = el.dataset;
  const other = S.sys && st.version !== version ? ` · ${sysName()} ${st.version ? "v" + st.version : "older version"}` : "";
  el.textContent = "v" + version + other;
  if (!S.sys) $("#updated").hidden = st.version === version && st.build === build;
}
async function refreshStatus() {
  try {
    const st = await api("/api/status", { bg: true });
    S.status = st;
    showVersion(st);
    const p = st.progress, btn = $("#scanbtn"), box = $("#scanstate");
    if (p.running) {
      btn.disabled = true; btn.textContent = "Scanning…";
      box.innerHTML = `<b>${esc(p.phase || "Scanning")}</b> · ${num(p.files)} files · ${bytes(p.bytes)}<br><span title="${esc(p.current)}">${esc((p.current || "").slice(-70))}</span>`;
      clearTimeout(pollTimer); pollTimer = setTimeout(refreshStatus, 2000);
    } else {
      btn.disabled = false; btn.textContent = "Scan now";
      const l = st.last;
      box.innerHTML = l ? (l.status === "failed"
        ? `<span class="up">Last scan failed: ${esc(l.error || "")}</span>`
        : `Last scan <b>${ago(l.started)}</b>${st.next_run ? " · next " + date(st.next_run) : ""}`) : "No scans yet";
      if (S.wasRunning) { S.wasRunning = false; await loadScans(true); route(); }
    }
    S.wasRunning = p.running;
    if (S.error) { await loadScans(false); route(); } // it is back online
  } catch (e) {
    if (e instanceof Stale) return;
    S.status = null;
    $("#scanbtn").disabled = true;
    $("#scanstate").innerHTML = `<span class="up">${multi() ? esc(sysName()) + " is offline" : "Offline"}</span>`;
  }
}

async function loadScans(jumpLatest) {
  try {
    S.scans = await api("/api/scans", { bg: true });
    S.error = "";
  } catch (e) {
    if (e instanceof Stale) throw e;
    S.scans = [];
    S.error = e.message;
  }
  if (jumpLatest || !S.scans.some((s) => s.id === S.scan && s.status === "done")) S.scan = latestDone();
}

/* ---------- systems ---------- */
function renderSystems() {
  const el = $("#systems");
  el.hidden = !multi();
  el.innerHTML = S.systems.map((s) =>
    `<button data-sys="${s.id}" aria-pressed="${s.id === S.sys}">${esc(s.name)}</button>`).join("");
  el.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => openSystem(+b.dataset.sys, S.view)));
}

/* show a view on a system; reports, folders and shares differ, so start fresh there */
async function openSystem(sys, view, opts = {}) {
  if (sys !== S.sys) {
    Object.assign(S, { sys, scan: null, scans: [], dir: null, vol: "", share: "", typeCat: "", histPath: "",
      status: null, error: "", wasRunning: false });
    S.seq++;
    clearTimeout(pollTimer);
    renderSystems();
    main.innerHTML = '<div class="empty">Loading…</div>';
    try { await Promise.all([refreshStatus(), loadScans(true)]); } catch (e) { return; } // switched again meanwhile
  }
  go(view, opts);
}

/* ---------- routing ---------- */
function go(view, opts = {}) {
  S.view = view;
  if ("dir" in opts) { S.dir = opts.dir; S.vol = opts.vol || ""; }
  if ("histPath" in opts) S.histPath = opts.histPath;
  if (view !== "usage" && !("dir" in opts)) { /* keep folder position */ }
  if (view === "usage" || view === "types") S.sort = { key: "size", desc: true };
  route();
}

async function route() {
  S.seq++;
  document.querySelectorAll(".sidebar button").forEach((b) => b.classList.toggle("active", b.dataset.view === S.view));
  const h = [S.view, S.scan || "", S.view === "usage" && S.dir ? S.dir : "", S.view === "history" ? encodeURIComponent(S.histPath) : "",
    S.sys || "", S.view === "usage" ? encodeURIComponent(S.vol) : ""].join("/").replace(/\/+$/, "");
  if (location.hash.slice(1) !== h) history.replaceState(null, "", "#" + h);
  renderTimeline();
  if (S.error && !(S.view === "overview" && multi())) {
    main.innerHTML = `<div class="empty">${esc(S.error)}</div>`;
    return;
  }
  if (!S.scan && !(S.view === "overview" && multi())) {
    const running = S.status && S.status.progress.running;
    main.innerHTML = `<div class="empty"><p style="font-size:16px">No report yet.</p>
      <p>${running ? "The first scan is running — results appear here when it finishes." : 'Press <b>Scan now</b> to create the first report, or wait for the nightly scan.'}</p></div>`;
    return;
  }
  try {
    await VIEWS[S.view]();
  } catch (e) {
    if (!(e instanceof Stale)) main.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

function readHash() {
  const [v, scan, dir, hp, sys, vol] = location.hash.slice(1).split("/");
  if (v && VIEWS[v]) S.view = v;
  if (scan) S.scan = +scan;
  S.dir = dir ? +dir : null;
  if (hp) S.histPath = decodeURIComponent(hp);
  S.vol = vol ? decodeURIComponent(vol) : "";
  return S.systems.some((s) => s.id === +sys) ? +sys : 0;
}

/* ---------- theme ---------- */
function applyTheme(t) {
  if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
}
try { applyTheme(localStorage.getItem("ss-theme")); } catch (_) { /* ignore */ }
$("#themebtn").addEventListener("click", () => {
  const dark = document.documentElement.dataset.theme
    ? document.documentElement.dataset.theme === "dark"
    : matchMedia("(prefers-color-scheme: dark)").matches;
  const t = dark ? "light" : "dark";
  applyTheme(t);
  try { localStorage.setItem("ss-theme", t); } catch (_) { /* ignore */ }
});

/* ---------- init ---------- */
$("#reload").addEventListener("click", () => location.reload());
document.querySelectorAll(".sidebar button").forEach((b) => b.addEventListener("click", () => {
  const v = b.dataset.view;
  if (v === "history") S.histPath = "";
  go(v, v === "usage" ? { dir: null } : {}); // Usage always starts at all volumes
}));
$("#scanbtn").addEventListener("click", async () => {
  try { await api("/api/scan", { method: "POST", bg: true }); S.wasRunning = true; } catch (e) { $("#scanstate").textContent = e.message; }
  refreshStatus();
});

(async function init() {
  try { S.systems = await request("/api/systems"); } catch (e) { /* server down: shown below */ }
  S.sys = readHash();
  renderSystems();
  await Promise.all([refreshStatus(), loadScans(false)]);
  route();
  setInterval(refreshStatus, 60000);
  window.addEventListener("hashchange", async () => {
    const key = () => [S.view, S.scan, S.dir, S.histPath, S.vol].join("|");
    const before = key();
    const sys = readHash();
    if (sys !== S.sys) {
      const { view, dir, vol, histPath } = S;
      await openSystem(sys, view, { dir, vol, histPath });
    } else if (key() !== before) route();
  });
})();
