// Pull requests, kept fresh in the background like Arc's live folders: every few
// minutes the router asks GitHub (through your gh logins) for open PRs. The panel's
// PR list reads the result from storage. New review requests can notify you and open
// in a "PRs" tab group; tabs Lumen opened close again once their PR is merged or closed.
// PRs that get merged or closed notify you too, and stay in the list (prDone) until
// you mark them read.
// Loaded into the background worker with importScripts.

const PR_POLL_MINUTES = 3;
const PR_DEFAULTS = { notify: true, autoOpen: false, autoClose: true };
const PR_GROUP = "PRs";

// Through the router the background already keeps open (askBridge, bridge-worker.js);
// without one, through a router started just for this request.
async function github(action, input = {}) {
  const viaBridge = await askBridge({ type: "github", action, input });
  if (viaBridge) return viaBridge.data;
  return new Promise((resolve, reject) =>
    chrome.runtime.sendNativeMessage("com.lumen.router", { type: "github", id: crypto.randomUUID(), action, input }, (res) => {
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      if (!res || res.error) return reject(new Error(res?.error || "No answer from the router."));
      resolve(res.data);
    })
  );
}

async function prSettings() {
  const { prSettings: s = {} } = await chrome.storage.local.get("prSettings");
  return { ...PR_DEFAULTS, ...s };
}

// "owner/repo#123" for any page of a PR (conversation, files, checks, with or without
// ?query or #anchor), ignoring case: GitHub's API and the tab (Dia's live folders, a
// pasted link) don't always spell the owner the same way.
const prKey = (url) => {
  const m = String(url || "").match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)(?:[/?#]|$)/i);
  return m ? `${m[1]}/${m[2]}#${m[3]}`.toLowerCase() : null;
};

// Tabs showing this PR, the one you used last first.
async function prTabs(url) {
  const key = prKey(url);
  const all = await chrome.tabs.query({ url: "https://github.com/*" });
  return all.filter((t) => prKey(t.url || t.pendingUrl) === key).sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
}

// Focus the tab already showing this PR (wherever it is: a live folder, a group,
// another window), or open it.
async function openPr(url, { active = true } = {}) {
  const [tab] = await prTabs(url);
  if (tab) {
    if (active) {
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
    }
    return null;
  }
  return chrome.tabs.create({ url, active });
}

// Opens PRs in the background, in a "PRs" tab group where the browser has groups.
async function openInGroup(urls) {
  const win = await chrome.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => null);
  const tabs = [];
  for (const url of urls) {
    if ((await prTabs(url)).length) continue;
    tabs.push(await chrome.tabs.create({ url, active: false, ...(win && { windowId: win.id }) }));
  }
  if (!tabs.length || !chrome.tabGroups || !win) return tabs;
  try {
    const [group] = await chrome.tabGroups.query({ title: PR_GROUP, windowId: win.id });
    const groupId = await chrome.tabs.group({ tabIds: tabs.map((t) => t.id), ...(group ? { groupId: group.id } : { createProperties: { windowId: win.id } }) });
    if (!group) await chrome.tabGroups.update(groupId, { title: PR_GROUP, color: "purple", collapsed: false });
  } catch {
    // no tab groups here: plain tabs are fine
  }
  return tabs;
}

let polling = null;
function pollPrs() {
  return (polling ??= doPoll().finally(() => (polling = null)));
}

async function doPoll() {
  const { prState: old = {}, prSeen, prOpened = {}, prDone = [] } = await chrome.storage.local.get(["prState", "prSeen", "prOpened", "prDone"]);
  let result;
  try {
    result = await github("prs");
  } catch (e) {
    await chrome.storage.local.set({ prState: { ...old, error: e.message, checkedAt: Date.now() } });
    // Without gh (or a login) there's nothing to poll for; the panel's ↻ tries again.
    if (/not found|not signed in|host not found|native messaging host/i.test(e.message)) chrome.alarms.clear("prs");
    return;
  }
  const settings = await prSettings();
  const review = result.items.filter((i) => i.group === "review");

  // The first check only learns what's there, so it doesn't open or announce everything.
  const fresh = prSeen ? review.filter((i) => !prSeen.includes(i.url)) : [];
  if (fresh.length && settings.notify) {
    for (const pr of fresh.slice(0, 5)) {
      chrome.notifications.create(`pr:${pr.url}`, {
        type: "basic",
        iconUrl: "icons/icon-128.png",
        title: `Review requested · ${pr.repo}#${pr.number}`,
        message: pr.title,
        contextMessage: pr.author ? `from ${pr.author}` : "",
      });
    }
  }
  if (fresh.length && settings.autoOpen) {
    for (const t of await openInGroup(fresh.map((i) => i.url))) prOpened[t.pendingUrl || t.url] = t.id;
  }

  // PRs that left the lists since last time, and tabs Lumen opened for PRs no longer
  // listed: were they merged or closed? (A review request also leaves once you review.)
  const open = new Set(result.items.map((i) => i.url));
  const left = (old.items || []).filter((i) => !open.has(i.url));
  const gone = [...new Set([...left.map((i) => i.url), ...Object.keys(prOpened).filter((u) => !open.has(u))])];
  const states = gone.length ? await github("states", { urls: gone }).catch(() => ({})) : {};
  for (const pr of left) {
    const state = states[pr.url];
    if ((state !== "MERGED" && state !== "CLOSED") || prDone.some((d) => d.url === pr.url)) continue;
    prDone.unshift({ ...pr, state, doneAt: Date.now() });
    if (settings.notify) {
      chrome.notifications.create(`pr:${pr.url}`, {
        type: "basic",
        iconUrl: "icons/icon-128.png",
        title: `${state === "MERGED" ? "Merged" : "Closed"} · ${pr.repo}#${pr.number}`,
        message: pr.title,
      });
    }
  }
  if (gone.length) {
    for (const url of Object.keys(prOpened).filter((u) => !open.has(u))) {
      const tab = await chrome.tabs.get(prOpened[url]).catch(() => null);
      if (!tab || prKey(tab.url) !== prKey(url)) delete prOpened[url]; // closed or navigated away: not ours anymore
      else if (states[url] === "MERGED" || states[url] === "CLOSED") {
        if (settings.autoClose) await chrome.tabs.remove(tab.id).catch(() => {});
        delete prOpened[url];
      }
    }
  }

  await chrome.storage.local.set({
    prState: { ...result, error: null, checkedAt: Date.now() },
    prSeen: review.map((i) => i.url),
    prOpened,
    prDone: prDone.slice(0, 30),
  });
  updatePrBadge();
}

// The toolbar badge: open PRs plus merged/closed ones you haven't marked read.
async function updatePrBadge() {
  const { prState: s = {}, prDone = [] } = await chrome.storage.local.get(["prState", "prDone"]);
  const n = (s.items || []).length + prDone.length;
  chrome.action.setBadgeText({ text: n ? String(n) : "" });
  chrome.action.setBadgeBackgroundColor({ color: "#d97757" });
}

// Marks merged/closed PRs read, which removes them from the list.
async function markPrsRead(urls) {
  const { prDone = [] } = await chrome.storage.local.get("prDone");
  await chrome.storage.local.set({ prDone: urls ? prDone.filter((d) => !urls.includes(d.url)) : [] });
  await updatePrBadge();
}

function schedulePrs() {
  chrome.alarms.create("prs", { periodInMinutes: PR_POLL_MINUTES, delayInMinutes: 0.1 });
}

chrome.runtime.onInstalled.addListener(schedulePrs);
chrome.runtime.onStartup.addListener(schedulePrs);
chrome.alarms.onAlarm.addListener((a) => a.name === "prs" && pollPrs());
chrome.notifications.onClicked.addListener((id) => {
  if (!id.startsWith("pr:")) return;
  chrome.notifications.clear(id);
  openPr(id.slice(3));
  markPrsRead([id.slice(3)]);
});

// From the panel: { type: "prs:refresh" } checks now; { type: "prs:open", url } opens one.
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === "prs:refresh") {
    schedulePrs();
    pollPrs().then(() => reply(true), () => reply(false));
    return true;
  }
  if (msg?.type === "prs:open") {
    openPr(msg.url).then(() => reply(true), () => reply(false));
    return true;
  }
  // { type: "prs:read", urls } marks those merged/closed PRs read; without urls, all of them.
  if (msg?.type === "prs:read") {
    markPrsRead(msg.urls).then(() => reply(true), () => reply(false));
    return true;
  }
});
