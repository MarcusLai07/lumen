// Lets the RAM view in one profile list and unload this profile's tabs. Each profile's
// copy of Lumen keeps one connection to the router open (a ~20 MB helper process, and
// the open connection also keeps this worker alive); the routers find each other
// through host/bridge.js. The PR poll (prs-worker.js) sends its GitHub requests over
// the same connection with askBridge(). Loaded into the background worker with
// importScripts, after tabmem.js.

let bridgePort = null;
let bridgeStarting = null;
const bridgeCalls = new Map(); // request id -> { resolve, reject, timer }
const BRIDGE_CALL_MS = 2 * 60 * 1000;

// Startup, the alarm and onStartup can all call this at once: connect only once.
function connectBridge() {
  if (bridgePort) return Promise.resolve();
  return (bridgeStarting ??= openBridge().finally(() => (bridgeStarting = null)));
}

async function openBridge() {
  const key = await TabMem.profileKey();
  let port;
  try {
    port = bridgePort = chrome.runtime.connectNative("com.lumen.router");
  } catch {
    return; // no router installed; the alarm tries again
  }
  port.onMessage.addListener(async (msg) => {
    if (msg?.id && bridgeCalls.has(msg.id)) return settleBridgeCall(msg.id, msg);
    if (msg?.type !== "bridge_call") return;
    let data;
    let error;
    try {
      if (msg.action === "tabs") data = await TabMem.snapshot();
      else if (msg.action === "unload") data = await TabMem.unload(msg.input?.ids || []);
      else if (msg.action === "focus") data = await TabMem.focus(msg.input?.id);
      else throw new Error(`Unknown action ${msg.action}`);
    } catch (e) {
      error = e.message;
    }
    if (bridgePort === port) port.postMessage({ type: "bridge_reply", callId: msg.callId, data, error });
  });
  port.onDisconnect.addListener(() => {
    const why = chrome.runtime.lastError?.message || "The local router stopped.";
    if (bridgePort === port) bridgePort = null; // not a newer connection's
    for (const id of [...bridgeCalls.keys()]) settleBridgeCall(id, { error: why });
  });
  port.postMessage({ type: "bridge", key });
}

// One request to the router over this connection, answered { data } or { error } with
// the same id. sendNativeMessage would start a new router (a Node process, plus the gh
// calls behind every GitHub login) for each request. Resolves null when there's no
// connection, so the caller can fall back.
async function askBridge(msg) {
  await connectBridge();
  const port = bridgePort;
  if (!port) return null;
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    const timer = setTimeout(() => settleBridgeCall(id, { error: "The local router didn't answer in time." }), BRIDGE_CALL_MS);
    bridgeCalls.set(id, { resolve: (data) => resolve({ data }), reject, timer });
    port.postMessage({ ...msg, id });
  });
}

function settleBridgeCall(id, res) {
  const call = bridgeCalls.get(id);
  if (!call) return;
  bridgeCalls.delete(id);
  clearTimeout(call.timer);
  res.error ? call.reject(new Error(res.error)) : call.resolve(res.data);
}

// If the router went away (or the browser stopped this worker), the alarm reconnects.
chrome.alarms.get("bridge").then((a) => a || chrome.alarms.create("bridge", { periodInMinutes: 1 }));
chrome.alarms.onAlarm.addListener((a) => a.name === "bridge" && connectBridge());
chrome.runtime.onStartup.addListener(connectBridge);
connectBridge();

chrome.tabs.onReplaced.addListener((added, removed) => TabMem.replaced(added, removed));

// The RAM view asks whether this profile is reachable. A worker from before the bridge
// existed doesn't answer, and the view offers to reload Lumen (each browser profile keeps
// its own copy of an unpacked extension, so each needs its own reload).
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type !== "bridge:status") return;
  connectBridge().then(() => reply({ connected: !!bridgePort }));
  return true;
});
