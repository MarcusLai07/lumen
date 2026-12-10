// The RAM view: how much memory the browser uses (read from macOS by the router, so it
// covers every profile and window), then the tabs of every profile, heaviest first.
// This profile's tabs come from tabmem.js directly; other profiles' through their own
// copies of Lumen (extension/bridge-worker.js, host/bridge.js). Unload one tab with its
// moon button, or tick several: an unloaded tab keeps its place (Dia folders and
// favorites too) and reloads when you open it.

import * as host from "./host.js";

const TabMem = self.TabMem; // extension/tabmem.js
const $ = (id) => document.getElementById(id);
const view = $("memory-view");
const els = {
  label: $("mem-label"),
  total: $("mem-total"),
  of: $("mem-of"),
  bar: $("mem-bar"),
  legend: $("mem-legend"),
  note: $("mem-note"),
  refresh: $("mem-refresh"),
  list: $("mem-list"),
  selectAll: $("mem-select-all"),
  selectIdle: $("mem-select-idle"),
  unload: $("mem-unload"),
};

const IDLE_MINUTES = 30; // "Select idle" picks tabs you haven't opened for this long
const POLL_MS = 15000; // re-read the tabs (yours and other profiles') this often while the view is open
const USAGE_EVERY = 2; // and the browser's memory every other time: macOS's top takes about a second of CPU to read it
const PARTS = [
  ["tabs", "Tabs"],
  ["app", "App"],
  ["extensions", "Extensions"],
  ["gpu", "Graphics"],
  ["other", "Other"],
];
const HEAP_TIP = "JavaScript memory this page reports. The whole tab uses more, and tabs from the same site can share it.";
const MOON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13.2 9.6A5.6 5.6 0 1 1 6.4 2.8a4.4 4.4 0 0 0 6.8 6.8z"/></svg>';
const FOLDER = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4.6A1.6 1.6 0 0 1 3.6 3h2.5l1.5 1.6h4.8A1.6 1.6 0 0 1 14 6.2v5.2a1.6 1.6 0 0 1-1.6 1.6H3.6A1.6 1.6 0 0 1 2 11.4z"/></svg>';

const mine = { key: null, name: null, self: true, tabs: [] };
let others = []; // [{ key, name, tabs } | { key, name, error }]
let othersError = "";
let bridgeOk = true; // is this profile's background reachable by the other profiles?
let selected = new Set(); // "profileKey|tabId"
const openUnloaded = new Set(JSON.parse(localStorage.getItem("memUnloadedOpen") || "[]")); // profiles showing their unloaded tabs
let usage = null; // last reading from the router
let result = ""; // "Unloaded 3 tabs · freed 420 MB", shown until the view closes
let session = null; // { done, before }: everything unloaded since the view opened, and the total before
let toast = () => {};
let onChange = () => {};
let poll = 0;
let lastDrawn = "";

// Memory sizes the way Activity Monitor counts them (1 GB = 1024³ bytes).
const ram = (b) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1024 ** 2))} MB`);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function ago(ms) {
  const m = Math.floor((Date.now() - ms) / 60000);
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  if (m < 60 * 24) return `${Math.floor(m / 60)}h`;
  return `${Math.floor(m / 1440)}d`;
}

function el(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") e.className = v;
    else if (k === "html") e.innerHTML = v; // only our own SVG constants
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v != null && v !== false) e.setAttribute(k, v === true ? "" : v);
  }
  e.append(...children.flat().filter((c) => c != null && c !== false));
  return e;
}

const profiles = () => [mine, ...others];
const sel = (p, t) => `${p.key}|${t.id}`;
const idleFor = (t) => (t.lastAccessed ? Date.now() - t.lastAccessed : 0);
const canUnload = (t) => !t.discarded && !t.active;
const everyTab = () => profiles().flatMap((p) => (p.tabs || []).map((t) => ({ p, t })));
const selectable = () => everyTab().filter(({ t }) => canUnload(t) && !t.audible);
const idle = () => selectable().filter(({ t }) => idleFor(t) >= IDLE_MINUTES * 60000);

// ---------- the browser's memory ----------

async function measure({ quiet = false } = {}) {
  if (!quiet) els.refresh.classList.add("spinning");
  try {
    usage = await host.memory();
    drawUsage();
  } catch (e) {
    usage = null;
    drawUsage(e.message);
  } finally {
    els.refresh.classList.remove("spinning");
  }
}

function drawUsage(error) {
  const u = usage;
  els.label.textContent = u ? `${u.browser} is using` : "Browser memory";
  els.total.textContent = u ? ram(u.total) : "–";
  els.of.textContent = u ? [`of ${Math.round(u.systemTotal / 1024 ** 3)} GB`, u.freePercent != null && `${u.freePercent}% free`].filter(Boolean).join(" · ") : "";
  els.bar.replaceChildren(
    ...(u ? PARTS.filter(([k]) => u.parts[k] > 0).map(([k, name]) => el("span", { class: `seg ${k}`, style: `flex-grow: ${u.parts[k]}`, title: `${name}: ${ram(u.parts[k])}` })) : [])
  );
  els.legend.replaceChildren(
    ...(u ? PARTS.filter(([k]) => u.parts[k] >= 1024 ** 2).map(([k, name]) => el("span", { class: "mem-key" }, el("i", { class: `seg ${k}` }), `${name} ${ram(u.parts[k])}`)) : [])
  );
  const note = error ? `Can't read memory: ${error}` : result;
  els.note.textContent = note;
  els.note.hidden = !note;
}

// ---------- tabs ----------

async function loadMine(measureHeaps = "new") {
  mine.tabs = await TabMem.snapshot({ measure: measureHeaps });
}

async function loadOthers() {
  try {
    const r = await host.profiles("list", { self: mine.key });
    mine.name = r.self?.name || mine.name;
    others = r.others || [];
    othersError = "";
  } catch (e) {
    others = [];
    othersError = e.message;
  }
}

// A background worker from before an update keeps running until Lumen is reloaded in
// that profile; it doesn't answer, so the view offers the reload.
async function checkBridge() {
  try {
    bridgeOk = !!(await chrome.runtime.sendMessage({ type: "bridge:status" }))?.connected;
  } catch {
    bridgeOk = false;
  }
}

function row(p, t) {
  const id = sel(p, t);
  const loaded = !t.discarded;
  const box = el("input", { type: "checkbox", "aria-label": `Select ${t.title}`, disabled: !canUnload(t) });
  box.checked = selected.has(id);
  const icon = el("img", { class: "mem-favicon", alt: "" });
  if (t.favIconUrl) icon.src = t.favIconUrl;
  const go = el("button", { type: "button", class: "mem-act", title: loaded ? "Go to this tab" : "Open (reloads it)", "aria-label": `Go to ${t.title}`, onclick: (e) => {
    e.stopPropagation();
    (p.self ? TabMem.focus(t.id) : host.profiles("focus", { key: p.key, id: t.id })).catch((err) => toast(err.message));
  } }, "↗");
  const sleep = canUnload(t)
    ? el("button", { type: "button", class: "mem-act", title: "Unload this tab", "aria-label": `Unload ${t.title}`, html: MOON, onclick: (e) => {
        e.stopPropagation();
        unload([{ key: p.key, id: t.id }]);
      } })
    : null;

  const r = el(
    "div",
    {
      class: `mem-row${loaded ? "" : " asleep"}${selected.has(id) ? " selected" : ""}`,
      title: t.active ? "The tab showing in that window" : null,
      onclick: (e) => {
        if (box.disabled || e.target === box) return;
        box.checked = !box.checked;
        box.dispatchEvent(new Event("change"));
      },
    },
    loaded ? box : el("span", { class: "mem-zz", title: "Unloaded: reloads when you open it" }, "z"),
    icon,
    el("span", { class: "mem-title", title: t.title }, t.title),
    el("span", { class: "mem-meta" },
      t.audible ? el("span", { class: "mem-mark", title: "Playing" }, "♪") : null,
      t.place ? el("span", { class: "mem-mark", title: `In ${t.place}`, html: FOLDER }) : null,
      el("span", { title: t.lastAccessed ? `Last opened ${new Date(t.lastAccessed).toLocaleString()}` : null }, t.active ? "this tab" : t.lastAccessed ? ago(t.lastAccessed) : ""),
      loaded && t.heap ? el("span", { class: "mem-heap", title: HEAP_TIP }, `≈${ram(t.heap)}`) : null),
    el("span", { class: "mem-acts" }, go, sleep)
  );
  box.addEventListener("change", () => {
    box.checked ? selected.add(id) : selected.delete(id);
    r.classList.toggle("selected", box.checked);
    drawActions();
  });
  return r;
}

function section(p) {
  const tabs = p.tabs || [];
  const loaded = tabs.filter((t) => !t.discarded).sort((a, b) => (b.heap ?? -1) - (a.heap ?? -1) || idleFor(b) - idleFor(a));
  const asleep = tabs.filter((t) => t.discarded).sort((a, b) => idleFor(a) - idleFor(b));
  const js = loaded.reduce((s, t) => s + (t.heap || 0), 0);
  const head = el("div", { class: "mem-profile" },
    el("strong", {}, p.name || (p.self ? "This profile" : "Other profile")),
    p.self && others.length ? el("span", { class: "mem-here" }, "here") : null,
    el("span", { class: "mem-count" }, p.error ? "" : [`${loaded.length} loaded`, js && `≈${ram(js)}`].filter(Boolean).join(" · ")));
  if (p.error) return [head, el("p", { class: "hint mem-hint" }, `Couldn't reach this profile: ${p.error}`)];
  const stale = p.self && !bridgeOk
    ? el("div", { class: "mem-stale" },
        el("span", {}, "Your other profiles can't see these tabs until Lumen is reloaded in this profile."),
        el("button", { type: "button", onclick: () => chrome.runtime.reload() }, "Reload Lumen"))
    : null;
  const showAsleep = openUnloaded.has(p.key);
  const toggle = asleep.length
    ? el("button", { type: "button", class: `mem-more${showAsleep ? " open" : ""}`, "aria-expanded": String(showAsleep), onclick: () => {
        showAsleep ? openUnloaded.delete(p.key) : openUnloaded.add(p.key);
        localStorage.setItem("memUnloadedOpen", JSON.stringify([...openUnloaded]));
        drawList(true);
      } }, `${asleep.length} unloaded`)
    : null;
  return [head, stale, el("div", { class: "mem-group" }, ...loaded.map((t) => row(p, t)), toggle, ...(showAsleep ? asleep.map((t) => row(p, t)) : []))].filter(Boolean);
}

// force: redraw even if nothing changed (polls skip redraws so hovering isn't disturbed).
function drawList(force = false) {
  const live = new Set(selectable().map(({ p, t }) => sel(p, t)));
  selected = new Set([...selected].filter((id) => live.has(id)));
  const signature = JSON.stringify([profiles(), othersError, bridgeOk, [...selected], [...openUnloaded]]);
  if (!force && signature === lastDrawn) return;
  lastDrawn = signature;
  const notes = [
    othersError && `Other profiles: ${othersError}`,
    !others.length && !othersError && "Other profiles show up here once Lumen is on in them too (reload it there after updating).",
  ].filter(Boolean);
  els.list.replaceChildren(...profiles().flatMap(section), ...notes.map((n) => el("p", { class: "hint mem-hint" }, n)));
  drawActions();
  onChange(els.list);
}

function drawActions() {
  const all = selectable();
  const allOn = all.length > 0 && all.every(({ p, t }) => selected.has(sel(p, t)));
  els.selectAll.textContent = allOn ? "Clear" : "Select all";
  els.selectAll.disabled = !all.length;
  els.selectIdle.disabled = !idle().length;
  els.selectIdle.title = `Tabs you haven't opened for ${IDLE_MINUTES} minutes or more (not ones playing sound), in every profile`;
  els.unload.disabled = !selected.size;
  els.unload.textContent = selected.size ? `Unload ${selected.size}` : "Unload";
}

els.selectAll.addEventListener("click", () => {
  const all = selectable();
  const allOn = all.length && all.every(({ p, t }) => selected.has(sel(p, t)));
  selected = allOn ? new Set() : new Set(all.map(({ p, t }) => sel(p, t)));
  drawList(true);
});
els.selectIdle.addEventListener("click", () => {
  selected = new Set(idle().map(({ p, t }) => sel(p, t)));
  drawList(true);
});

// ---------- unloading ----------

// items: [{ key, id }] across profiles.
async function unload(items) {
  const before = usage?.total;
  els.unload.disabled = true;
  els.unload.textContent = "Unloading…";
  const byProfile = new Map();
  for (const { key, id } of items) byProfile.set(key, [...(byProfile.get(key) || []), id]);
  const errors = [];
  let done = 0;
  for (const [key, ids] of byProfile) {
    try {
      const r = key === mine.key ? await TabMem.unload(ids) : await host.profiles("unload", { key, ids });
      done += r.done;
      errors.push(...r.errors);
    } catch (e) {
      errors.push(e.message);
    }
  }
  for (const { key, id } of items) selected.delete(`${key}|${id}`);
  if (done) {
    session ??= { done: 0, before };
    session.done += done;
    result = `Unloaded ${plural(session.done, "tab")}`;
  }
  await Promise.all([loadMine(), others.length ? loadOthers() : null]);
  drawList(true);
  drawUsage();
  if (errors.length) toast(`Couldn't unload ${plural(errors.length, "tab")}: ${errors[0]}`);
  else if (done) toast(`${plural(done, "tab")} unloaded. They stay in place and reload when you open them.`);
  // The tabs' processes take a moment to exit; then show what everything so far freed.
  if (done && session.before) {
    setTimeout(async () => {
      await measure();
      const freed = usage ? session.before - usage.total : 0;
      result = `Unloaded ${plural(session.done, "tab")}${freed >= 10 * 1024 ** 2 ? ` · freed ${ram(freed)}` : ""}`;
      drawUsage();
    }, 1800);
  }
}

els.unload.addEventListener("click", () => unload([...selected].map((s) => ({ key: s.slice(0, s.indexOf("|")), id: Number(s.slice(s.indexOf("|") + 1)) }))));

// ---------- keeping it current ----------

const visible = () => !view.hidden;
let pending = 0;
const soon = () =>
  visible() &&
  (clearTimeout(pending),
  (pending = setTimeout(async () => {
    await loadMine();
    drawList();
  }, 300)));

chrome.tabs.onCreated.addListener(soon);
chrome.tabs.onRemoved.addListener(soon);
chrome.tabs.onActivated.addListener(soon);
chrome.tabs.onUpdated.addListener((_, info) => {
  if ("discarded" in info || "audible" in info || "groupId" in info || info.title || info.status === "complete") soon();
});
// Unloading gives a tab a new id: keep it selected.
chrome.tabs.onReplaced?.addListener((added, removed) => {
  const before = `${mine.key}|${removed}`;
  if (selected.delete(before)) selected.add(`${mine.key}|${added}`);
  soon();
});

els.refresh.addEventListener("click", async () => {
  measure();
  await Promise.all([loadMine("all"), loadOthers()]);
  drawList(true);
});

function startPolling() {
  clearInterval(poll);
  let tick = 0;
  poll = setInterval(async () => {
    if (!visible()) return clearInterval(poll);
    if (document.hidden) return;
    if (++tick % USAGE_EVERY === 0) measure({ quiet: true });
    await Promise.all([loadMine(), loadOthers(), checkBridge()]);
    drawList();
  }, POLL_MS);
}

// changed(list) is called after each redraw (the panel animates the rows in).
export async function renderMemory({ changed, toast: t } = {}) {
  onChange = changed || (() => {});
  toast = t || (() => {});
  result = "";
  session = null;
  selected.clear();
  lastDrawn = "";
  mine.key ??= await TabMem.profileKey();
  drawUsage();
  measure();
  await loadMine(false); // titles first, numbers right after
  drawList(true);
  await Promise.all([loadMine("all"), loadOthers(), checkBridge()]);
  drawList();
  startPolling();
}
