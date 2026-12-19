// Redwood City development projects: renders data/projects.json right away,
// then checks the City's live API for new or removed projects, and refreshes
// a project from the API whenever someone opens it.

const API = "https://webgis.redwoodcity.org/gissvc/api/PlanningProjects";

const STAGES = [
  { key: "all", label: "All" },
  { key: "proposed", label: "Proposed" },
  { key: "approved", label: "Approved" },
  { key: "construction", label: "Under Construction", short: "Construction" },
  { key: "completed", label: "Completed" },
];
const STAGE_ORDER = { proposed: 0, approved: 1, construction: 2, completed: 3 };

// The City uses detailed statuses; group them the way its own gallery does.
function stageOf(status = "") {
  const s = status.toLowerCase();
  if (/built|complete[d]?$|occup|finished/.test(s) && !/application/.test(s)) return "completed";
  if (/construction/.test(s)) return "construction";
  if (/approved|entitled/.test(s)) return "approved";
  return "proposed";
}

const $ = (sel) => document.querySelector(sel);
const els = {
  grid: $("#grid"), stats: $("#stats"), stages: $("#stages"), q: $("#q"),
  type: $("#type"), sort: $("#sort"), count: $("#count"), empty: $("#empty"),
  reset: $("#reset"), updated: $("#updated"), sheet: $("#sheet"),
  sheetBody: $("#sheet-body"), toolbar: $("#toolbar"),
};

const state = { projects: [], stage: "all", q: "", type: "", sort: "new", fresh: new Set() };

/* ---------- Parsing the City's API (it returns HTML fragments) ---------- */

function decode(s) {
  const t = document.createElement("textarea");
  t.innerHTML = s;
  return t.value;
}
const text = (frag) => decode(frag.replace(/<[^>]+>/g, " ")).replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
const https = (u) => u.trim().replace(/^http:\/\//, "https://");

function parseList(frag) {
  const out = [];
  let group = null;
  const re = /ProjectGroup">([^<]+)<|ShowPlanningProjectDetail\((\d+)\);return false;" title="([^"]*)">([^<]*)</g;
  for (const m of frag.matchAll(re)) {
    if (m[1]) group = text(m[1]);
    else out.push({ id: +m[2], group, address: text(m[3]), name: text(m[4]) });
  }
  return out;
}

function parseDetail(id, frag) {
  const row = (label) => {
    const m = frag.match(new RegExp(`<b>${label}</b></td>\\s*<td[^>]*>([\\s\\S]*?)</td>`));
    return m ? text(m[1]) : null;
  };
  const d = { id };
  let m = frag.match(/class="bigsymbol[^"]*">\s*(\d+)\s*</);
  d.mapNumber = m ? +m[1] : null;
  m = frag.match(/class="bigsymbol[^"]*">[\s\S]*?<b>([\s\S]*?)<\/b>/);
  d.name = m ? text(m[1]) : null;
  m = frag.match(/<img[^>]+src="([^"]+_240\.jpg)"/);
  d.thumb = m ? https(m[1]) : null;
  m = frag.match(/href="([^"]+_HR\.jpg)"/);
  d.image = m ? https(m[1]) : d.thumb;
  m = frag.match(/<i>([\s\S]*?)<\/i><\/td>/);
  d.description = m ? m[1].split(/<\/p>|<br\s*\/?>|<\/div>/i).map(text).filter(Boolean) : [];
  d.address = row("Address");
  d.type = row("Type");
  d.status = row("Status");
  m = frag.match(/<b>Planner:<\/b>([\s\S]*?)<\/td>/);
  if (m) {
    const p = {};
    const e = m[1].match(/mailto:([^"]+)"/);
    if (e) p.email = e[1].trim();
    for (const part of m[1].split(/<br\s*\/?>/i).map(text).filter(Boolean)) {
      if (part.includes("@")) continue;
      if (/\d{3}.\d{3}.\d{4}/.test(part)) p.phone = part;
      else if (!p.name) p.name = part;
    }
    d.planner = Object.keys(p).length ? p : null;
  } else d.planner = null;
  m = frag.match(/href="([^"]+)"[^>]*><b>View More Information/);
  d.moreInfo = m ? https(m[1]) : null;
  d.mapLink = `https://webgis.redwoodcity.org/community/?task=pp&pid=${id}`;
  return d;
}

async function api(path = "") {
  const r = await fetch(API + path, { cache: "no-store" });
  if (!r.ok) throw new Error(r.status);
  return r.json(); // a JSON string holding HTML
}

/* ---------- Rendering ---------- */

const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const stageLabel = (k) => STAGES.find((s) => s.key === k)?.label ?? "";

function visible() {
  const q = state.q.trim().toLowerCase();
  let list = state.projects.filter((p) =>
    (state.stage === "all" || p.stage === state.stage) &&
    (!state.type || p.type === state.type) &&
    (!q || p.search.includes(q)));
  const by = {
    new: (a, b) => b.id - a.id,
    name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }),
    address: (a, b) => (a.street || "").localeCompare(b.street || "") || parseInt(a.address) - parseInt(b.address),
    stage: (a, b) => STAGE_ORDER[a.stage] - STAGE_ORDER[b.stage] || b.id - a.id,
  }[state.sort];
  return list.sort(by);
}

function card(p, i) {
  const showName = p.name && p.name.trim() !== p.address?.trim();
  return `<li style="--i:${i}">
    <button class="card" type="button" data-id="${p.id}" aria-label="${esc(p.name)}, ${esc(p.address)}, ${esc(p.status)}">
      <div class="card-media"><img src="${esc(p.image)}" data-fallback="${esc(p.thumb)}" alt="" loading="lazy" decoding="async"></div>
      <div class="card-body">
        <h3 class="card-title">${esc(showName ? p.name : p.address)}</h3>
        ${showName ? `<p class="card-address">${esc(p.address)}</p>` : ""}
        <div class="card-meta">
          <span class="pill" data-stage="${p.stage}">${esc(stageLabel(p.stage))}</span>
          <span class="tag">${esc(p.type)}</span>
          ${state.fresh.has(p.id) ? `<span class="tag new-badge">New</span>` : ""}
        </div>
      </div>
    </button>
  </li>`;
}

function render() {
  const list = visible();
  els.grid.innerHTML = list.map(card).join("");
  els.empty.hidden = list.length > 0;
  const n = list.length;
  els.count.textContent = `${n} project${n === 1 ? "" : "s"}`;
}

function renderStats() {
  const counts = { proposed: 0, approved: 0, construction: 0, completed: 0 };
  for (const p of state.projects) counts[p.stage]++;
  els.stats.innerHTML = STAGES.slice(1).map((s) =>
    `<button class="stat" type="button" data-go="${s.key}"><dd>${counts[s.key]}</dd><dt data-stage="${s.key}">${s.label}</dt></button>`).join("");
}

function renderTypes() {
  const types = [...new Set(state.projects.map((p) => p.type).filter(Boolean))].sort();
  const cur = els.type.value;
  els.type.innerHTML = `<option value="">All types</option>` + types.map((t) => `<option>${esc(t)}</option>`).join("");
  els.type.value = types.includes(cur) ? cur : "";
}

function renderStages() {
  els.stages.innerHTML = `<span class="thumb" aria-hidden="true"></span>` + STAGES.map((s) =>
    `<button type="button" role="radio" data-stage-btn="${s.key}" aria-checked="${s.key === state.stage}">${s.short ? `<span class="full">${s.label}</span><span class="short">${s.short}</span>` : s.label}</button>`).join("");
  moveThumb(false);
}

function moveThumb(animate = true) {
  const btn = els.stages.querySelector(`[data-stage-btn="${state.stage}"]`);
  const thumb = els.stages.querySelector(".thumb");
  if (!btn || !thumb) return;
  if (!animate) thumb.style.transition = "none";
  thumb.style.width = `${btn.offsetWidth}px`;
  thumb.style.transform = `translateX(${btn.offsetLeft}px)`;
  if (!animate) { thumb.offsetWidth; thumb.style.transition = ""; }
}

function setStage(key, { scroll = false } = {}) {
  state.stage = key;
  els.stages.querySelectorAll("[data-stage-btn]").forEach((b) => b.setAttribute("aria-checked", b.dataset.stageBtn === key));
  els.stages.querySelector(`[data-stage-btn="${key}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  moveThumb();
  render();
  syncURL();
  if (scroll) els.toolbar.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

/* ---------- Detail sheet ---------- */

function sheetHTML(p) {
  const pl = p.planner || {};
  const facts = [
    ["Status", esc(p.status)],
    ["Type", esc(p.type)],
    pl.name && ["Planner", esc(pl.name)],
    pl.email && ["Email", `<a href="mailto:${esc(pl.email)}">${esc(pl.email)}</a>`],
    pl.phone && ["Phone", `<a href="tel:${esc(pl.phone.replace(/[^\d+]/g, ""))}">${esc(pl.phone)}</a>`],
  ].filter(Boolean);
  return `
    <button class="sheet-close" type="button" data-close aria-label="Close">
      <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M1.5 1.5l9 9M10.5 1.5l-9 9" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/></svg>
    </button>
    <div class="sheet-media"><a href="${esc(p.image)}" target="_blank" rel="noopener" aria-label="Open full-size image"><img src="${esc(p.image)}" data-fallback="${esc(p.thumb)}" alt="Rendering of ${esc(p.name)}"></a></div>
    <div class="sheet-content">
      <span class="pill" data-stage="${p.stage}">${esc(stageLabel(p.stage))}</span>
      <h2 id="sheet-title">${esc(p.name)}</h2>
      <p class="sheet-address">${esc(p.address)}</p>
      <div class="sheet-desc">${p.description.map((t) => `<p>${esc(t)}</p>`).join("")}</div>
      <dl class="facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
      <div class="sheet-actions">
        ${p.moreInfo ? `<a class="btn" href="${esc(p.moreInfo)}" target="_blank" rel="noopener">City project page</a>` : ""}
        <a class="btn secondary" href="${esc(p.mapLink)}" target="_blank" rel="noopener">View on City map</a>
        <a class="btn secondary" href="https://maps.apple.com/?q=${encodeURIComponent(p.address + ", Redwood City, CA")}" target="_blank" rel="noopener">Directions</a>
        <button class="btn secondary" type="button" data-share>Copy link</button>
      </div>
      <p class="sheet-note" id="sheet-note"></p>
    </div>`;
}

let openId = null;
function openProject(id, { push = true } = {}) {
  const p = state.projects.find((x) => x.id === id);
  if (!p) return;
  openId = id;
  els.sheetBody.innerHTML = sheetHTML(p);
  els.sheetBody.scrollTop = 0;
  if (!els.sheet.open) els.sheet.showModal();
  if (push) syncURL(true);
  refreshOne(id);
}

function closeProject({ push = true } = {}) {
  if (!els.sheet.open) return;
  openId = null;
  els.sheet.close();
  if (push) syncURL(true);
}

/* ---------- URL state (shareable links; ?id= matches the City's links) ---------- */

function syncURL(history = false) {
  const u = new URL(location.href);
  for (const k of ["id", "stage", "q", "type", "sort"]) u.searchParams.delete(k);
  if (openId) u.searchParams.set("id", openId);
  if (state.stage !== "all") u.searchParams.set("stage", state.stage);
  if (state.q) u.searchParams.set("q", state.q);
  if (state.type) u.searchParams.set("type", state.type);
  if (state.sort !== "new") u.searchParams.set("sort", state.sort);
  if (u.href === location.href) return;
  history ? window.history.pushState(null, "", u) : window.history.replaceState(null, "", u);
}

function readURL() {
  const u = new URL(location.href);
  state.stage = STAGES.some((s) => s.key === u.searchParams.get("stage")) ? u.searchParams.get("stage") : "all";
  state.q = u.searchParams.get("q") || "";
  state.type = u.searchParams.get("type") || "";
  state.sort = u.searchParams.get("sort") || "new";
  els.q.value = state.q;
  els.sort.value = state.sort;
  return +u.searchParams.get("id") || null;
}

/* ---------- Data ---------- */

function prepare(p) {
  p.name = p.name || p.address || `Project ${p.id}`;
  p.stage = stageOf(p.status);
  p.street = (p.address || "").replace(/^[\d\s\-–&,/]+/, "").toLowerCase();
  p.search = [p.name, p.address, p.type, p.status, p.planner?.name, ...p.description].join(" ").toLowerCase();
  return p;
}

function setUpdated(iso, live) {
  const when = iso ? new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }) : null;
  els.updated.innerHTML = live
    ? `<span class="live-dot" aria-hidden="true"></span>Checked against the City’s live data just now.`
    : when ? `Data last synced ${when}.` : "";
}

async function refreshOne(id) {
  try {
    const fresh = prepare(parseDetail(id, await api(`/${id}`)));
    const i = state.projects.findIndex((p) => p.id === id);
    if (i < 0 || !fresh.status) return;
    const old = state.projects[i];
    fresh.name = fresh.name || old.name;
    if (JSON.stringify({ ...old, search: 0 }) === JSON.stringify({ ...fresh, search: 0 })) return;
    state.projects[i] = fresh;
    renderStats(); render();
    if (openId === id) {
      const scroll = els.sheetBody.scrollTop;
      els.sheetBody.innerHTML = sheetHTML(fresh);
      els.sheetBody.scrollTop = scroll;
      $("#sheet-note").textContent = "Updated with the latest from the City.";
    }
  } catch { /* the saved copy is still shown */ }
}

async function syncLive(snapshotIds) {
  try {
    const listing = parseList(await api());
    if (listing.length < 10) return;
    const liveIds = new Set(listing.map((x) => x.id));
    const added = listing.filter((x) => !snapshotIds.has(x.id));
    const details = await Promise.all(added.map(async (x) => {
      try {
        const d = parseDetail(x.id, await api(`/${x.id}`));
        d.name ||= x.name; d.address ||= x.address; d.type ||= x.group;
        return prepare(d);
      } catch { return null; }
    }));
    let changed = false;
    for (const d of details.filter(Boolean)) { state.projects.push(d); state.fresh.add(d.id); changed = true; }
    const before = state.projects.length;
    state.projects = state.projects.filter((p) => liveIds.has(p.id));
    if (state.projects.length !== before) changed = true;
    if (changed) { renderStats(); renderTypes(); render(); }
    setUpdated(null, true);
  } catch { /* offline or City API down: keep the synced copy */ }
}

async function init() {
  const openFromURL = readURL();
  renderStages();
  let snapshot = { projects: [] };
  try {
    snapshot = await (await fetch("data/projects.json", { cache: "no-cache" })).json();
  } catch {
    els.updated.textContent = "Couldn’t load saved data; trying the City’s live data…";
  }
  state.projects = snapshot.projects.map(prepare);
  renderStats(); renderTypes();
  els.type.value = state.type;
  els.grid.classList.add("intro");
  render();
  setTimeout(() => els.grid.classList.remove("intro"), 1000);
  setUpdated(snapshot.updated, false);
  if (openFromURL) openProject(openFromURL, { push: false });
  await syncLive(new Set(snapshot.projects.map((p) => p.id)));
  if (openFromURL && !els.sheet.open) openProject(openFromURL, { push: false });
}

/* ---------- Events ---------- */

els.stages.addEventListener("click", (e) => {
  const b = e.target.closest("[data-stage-btn]");
  if (b) setStage(b.dataset.stageBtn);
});
els.stages.addEventListener("keydown", (e) => {
  if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
  const i = STAGES.findIndex((s) => s.key === state.stage);
  const next = STAGES[(i + (e.key === "ArrowRight" ? 1 : STAGES.length - 1)) % STAGES.length].key;
  setStage(next);
  els.stages.querySelector(`[data-stage-btn="${next}"]`).focus();
});
els.stats.addEventListener("click", (e) => {
  const b = e.target.closest("[data-go]");
  if (b) setStage(b.dataset.go, { scroll: true });
});

let qTimer;
els.q.addEventListener("input", () => {
  state.q = els.q.value;
  render(); // filter on every keystroke: no debounce on the input path
  clearTimeout(qTimer);
  qTimer = setTimeout(() => syncURL(), 400); // only the URL write is deferred
});
els.type.addEventListener("change", () => { state.type = els.type.value; render(); syncURL(); });
els.sort.addEventListener("change", () => { state.sort = els.sort.value; render(); syncURL(); });
els.reset.addEventListener("click", () => {
  state.q = ""; els.q.value = ""; state.type = ""; els.type.value = "";
  setStage("all");
});

els.grid.addEventListener("click", (e) => {
  const c = e.target.closest(".card");
  if (c) openProject(+c.dataset.id);
});

els.sheet.addEventListener("click", async (e) => {
  if (e.target === els.sheet || e.target.closest("[data-close]")) return closeProject();
  if (e.target.closest("[data-share]")) {
    try {
      await navigator.clipboard.writeText(location.href);
      $("#sheet-note").textContent = "Link copied.";
    } catch { $("#sheet-note").textContent = location.href; }
  }
});
els.sheet.addEventListener("cancel", (e) => { e.preventDefault(); closeProject(); });
els.sheet.addEventListener("close", () => { if (openId) { openId = null; syncURL(true); } });

window.addEventListener("popstate", () => {
  const id = readURL();
  els.type.value = state.type;
  els.stages.querySelectorAll("[data-stage-btn]").forEach((b) => b.setAttribute("aria-checked", b.dataset.stageBtn === state.stage));
  moveThumb(); render();
  id ? openProject(id, { push: false }) : closeProject({ push: false });
});

// Images: fade in once decoded; fall back to the small thumbnail if the large one is missing.
document.addEventListener("load", (e) => { if (e.target.tagName === "IMG") e.target.classList.add("loaded"); }, true);
document.addEventListener("error", (e) => {
  const img = e.target;
  if (img.tagName !== "IMG") return;
  const fb = img.dataset.fallback;
  if (fb && img.src !== fb) img.src = fb;
  else img.classList.add("loaded");
}, true);

// Show the hairline under the toolbar only once it's floating over content.
new IntersectionObserver(([e]) => els.toolbar.classList.toggle("stuck", e.intersectionRatio < 1), { threshold: 1, rootMargin: "-1px 0px 0px 0px" }).observe(els.toolbar);
window.addEventListener("resize", () => moveThumb(false));

init();
