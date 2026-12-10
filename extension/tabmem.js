// Tabs and their memory, for the RAM view. Shared by the panel (this profile's tabs)
// and the background bridge (bridge-worker.js), which answers the RAM view of your
// other profiles. Loaded as a classic script in both: self.TabMem.
//
// Extensions can't see a tab's real memory, so `heap` is the JavaScript memory the
// page reports (performance.memory): good for ranking, lower than the whole tab.
//
// Dia quirks (found while testing): an unloaded tab comes back with a new id, and with
// groupId -1 even though Dia keeps it in its folder. So the folder is noted before
// unloading (session storage "unloadedPlaces") and moved along when the id changes
// (the background's onReplaced listener).

self.TabMem = (() => {
  const heaps = new Map(); // tab id -> bytes

  const own = (t) => (t.url || t.pendingUrl || "").startsWith(chrome.runtime.getURL(""));
  const measurable = (t) => !t.discarded && /^(https?|file):/.test(t.url || "");

  function heapScript() {
    return performance.memory ? performance.memory.usedJSHeapSize : null;
  }

  // A frozen page gets 1.5 s to answer; pages that refuse (the browser's own) get no number.
  async function measureOne(t) {
    const run = chrome.scripting.executeScript({ target: { tabId: t.id }, func: heapScript }).catch(() => []);
    const [r] = await Promise.race([run, new Promise((res) => setTimeout(() => res([]), 1500))]);
    if (r?.result) heaps.set(t.id, r.result);
  }

  // Random, made once per profile: tells the profiles apart (see host/bridge.js).
  async function profileKey() {
    const { profileKey: key } = await chrome.storage.local.get("profileKey");
    if (key) return key;
    const fresh = crypto.randomUUID();
    await chrome.storage.local.set({ profileKey: fresh });
    return fresh;
  }

  async function context() {
    const [groups, stored] = await Promise.all([
      chrome.tabGroups?.query({}).catch(() => []) ?? [],
      chrome.storage.session.get("unloadedPlaces"),
    ]);
    return { titles: new Map(groups.map((g) => [g.id, g.title || "group"])), places: stored.unloadedPlaces || {} };
  }

  // A Dia folder is a tab group that tabGroups doesn't list; ordinary groups have titles.
  function placeOf(t, { titles, places }) {
    if (t.groupId != null && t.groupId !== -1) return titles.get(t.groupId) ?? "folder";
    return places[t.id] || "";
  }

  // This profile's tabs as plain data. measure: ask loaded pages for their memory
  // ("new" only those without a number yet, "all" every one again, false none).
  async function snapshot({ measure = "new" } = {}) {
    const [all, ctx] = await Promise.all([chrome.tabs.query({}), context()]);
    const tabs = all.filter((t) => !own(t));
    const ids = new Set(tabs.map((t) => t.id));
    for (const id of heaps.keys()) if (!ids.has(id)) heaps.delete(id);
    if (measure) await Promise.all(tabs.filter((t) => measurable(t) && (measure === "all" || !heaps.has(t.id))).map(measureOne));
    return tabs.map((t) => ({
      id: t.id,
      windowId: t.windowId,
      title: t.title || t.url || "Untitled",
      url: t.url || "",
      favIconUrl: /^(https?|data):/.test(t.favIconUrl || "") ? t.favIconUrl : "",
      discarded: !!t.discarded,
      active: !!t.active,
      audible: !!t.audible,
      lastAccessed: t.lastAccessed || 0,
      place: placeOf(t, ctx),
      heap: heaps.get(t.id) ?? null,
    }));
  }

  // Unload tabs: they keep their place and reload when opened.
  async function unload(ids) {
    const ctx = await context();
    const errors = [];
    let done = 0;
    for (const id of ids) {
      const t = await chrome.tabs.get(id).catch(() => null);
      if (!t || t.discarded || t.active) continue;
      const place = placeOf(t, ctx);
      try {
        const after = await chrome.tabs.discard(id);
        if (!after?.discarded) throw new Error("the browser kept it loaded");
        done++;
        heaps.delete(id);
        if (place) ctx.places[after.id] = place;
      } catch (e) {
        errors.push(`${t.title}: ${e.message}`);
      }
    }
    await chrome.storage.session.set({ unloadedPlaces: ctx.places });
    return { done, errors };
  }

  // Bring a tab to the front (an unloaded one reloads).
  async function focus(id) {
    const t = await chrome.tabs.update(id, { active: true });
    await chrome.windows.update(t.windowId, { focused: true }).catch(() => {});
    return true;
  }

  // An unloaded (or reloaded) tab can come back with a new id: keep its folder note.
  async function replaced(added, removed) {
    if (heaps.has(removed)) {
      heaps.set(added, heaps.get(removed));
      heaps.delete(removed);
    }
    const { unloadedPlaces: places = {} } = await chrome.storage.session.get("unloadedPlaces");
    if (!places[removed]) return;
    places[added] = places[removed];
    delete places[removed];
    await chrome.storage.session.set({ unloadedPlaces: places });
  }

  return { snapshot, unload, focus, replaced, profileKey };
})();
