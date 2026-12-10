// Profiles talking to each other, for the RAM view. Each browser profile's copy of
// Lumen keeps one router connected from its background worker (extension/
// bridge-worker.js) and says { type: "bridge", key }. That router then listens on a
// Unix socket in ~/Library/Caches/lumen/profiles, so the RAM view in any profile can
// ask the others for their tabs, and unload or focus one. One JSON object per line.
//
// The profile's name ("Personal", "Work") comes from the browser's own files: Lumen
// keeps its random key in chrome.storage.local, which lands in the profile's
// "Local Extension Settings/<Lumen's id>" folder; "Local State" names that profile.

const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");
const browsers = require("./browsers");

const DIR = path.join(os.homedir(), "Library", "Caches", "lumen", "profiles");
const { EXTENSION_ID } = browsers;
const CALL_TIMEOUT_MS = 8000;

// Unix socket paths are capped at 104 bytes, so files use a short form of the key.
const short = (key) => String(key).replace(/[^a-z0-9]/gi, "").slice(0, 12);
const sockPath = (key) => path.join(DIR, `${short(key)}.sock`);
const infoPath = (key) => path.join(DIR, `${short(key)}.json`);

const names = new Map(); // key -> { name, profile }
function profileOf(key) {
  if (names.has(key)) return names.get(key);
  for (const browser of browsers.find()) {
    for (const { dir, name } of browser.profiles) {
      const settings = path.join(browser.dir, dir, "Local Extension Settings", EXTENSION_ID);
      let files;
      try {
        files = fs.readdirSync(settings).filter((f) => /\.(log|ldb)$/.test(f));
      } catch {
        continue;
      }
      if (!files.some((f) => fs.readFileSync(path.join(settings, f)).includes(key))) continue;
      const found = { name, profile: `${browser.rel}/${dir}` };
      names.set(key, found);
      return found;
    }
  }
  return null; // not written to disk yet: try again later
}

// ---------- the bridge side (a profile's background connection) ----------

const pending = new Map(); // call id -> resolve
let served = null;

// callExtension(msg) sends to this router's own extension; replies come back through reply().
function serve(key, callExtension) {
  if (served) return;
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const sock = sockPath(key);
  fs.rmSync(sock, { force: true }); // a previous router for this profile; it exits with its port
  const server = net.createServer((conn) => {
    let buf = "";
    conn.on("data", (chunk) => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        let req;
        try {
          req = JSON.parse(line);
        } catch {
          continue;
        }
        const callId = `${req.callId}`;
        const timer = setTimeout(() => finish({ error: "The other profile didn't answer." }), CALL_TIMEOUT_MS);
        const finish = (res) => {
          clearTimeout(timer);
          pending.delete(callId);
          if (!conn.destroyed) conn.write(JSON.stringify({ callId, ...res }) + "\n");
        };
        pending.set(callId, finish);
        callExtension({ type: "bridge_call", callId, action: req.action, input: req.input || {} });
      }
    });
    conn.on("error", () => {});
  });
  server.listen(sock, () => {
    fs.chmodSync(sock, 0o600);
    const write = () => fs.writeFileSync(infoPath(key), JSON.stringify({ key, pid: process.pid, ...(profileOf(key) || {}) }), { mode: 0o600 });
    write();
    // The key may not be on disk yet when the worker has only just made it.
    if (!profileOf(key)) setTimeout(() => profileOf(key) && write(), 15000);
  });
  served = { key, server };
  const say = (what) => console.error(new Date().toISOString(), `bridge ${what}: ${profileOf(key)?.name || short(key)} (pid ${process.pid})`);
  say("up");
  process.on("exit", () => {
    say("down");
    // Only remove the files if they're still ours (a newer router may have taken over).
    try {
      if (JSON.parse(fs.readFileSync(infoPath(key), "utf8")).pid === process.pid) {
        fs.rmSync(sock, { force: true });
        fs.rmSync(infoPath(key), { force: true });
      }
    } catch {}
  });
}

function reply(msg) {
  pending.get(`${msg.callId}`)?.({ data: msg.data, error: msg.error });
}

// ---------- the asking side (the RAM view's router) ----------

function call(key, action, input) {
  return new Promise((resolve, reject) => {
    const conn = net.createConnection(sockPath(key));
    const callId = Math.random().toString(36).slice(2);
    let buf = "";
    const done = (fn, value) => {
      clearTimeout(timer);
      conn.destroy();
      fn(value);
    };
    const timer = setTimeout(() => done(reject, new Error("The other profile didn't answer.")), CALL_TIMEOUT_MS);
    conn.on("connect", () => conn.write(JSON.stringify({ callId, action, input }) + "\n"));
    conn.on("data", (chunk) => {
      buf += chunk;
      const nl = buf.indexOf("\n");
      if (nl < 0) return;
      const res = JSON.parse(buf.slice(0, nl));
      res.error ? done(reject, new Error(res.error)) : done(resolve, res.data);
    });
    conn.on("error", (e) =>
      done(reject, /ENOENT|ECONNREFUSED/.test(e.code) ? new Error("Lumen isn't running in that profile right now.") : e)
    );
  });
}

// Profiles whose router is listening, other than `self`.
function others(self) {
  let files = [];
  try {
    files = fs.readdirSync(DIR).filter((f) => f.endsWith(".json"));
  } catch {}
  const list = [];
  for (const f of files) {
    try {
      const info = JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8"));
      if (info.key === self) continue;
      try {
        process.kill(info.pid, 0); // still running?
      } catch {
        fs.rmSync(path.join(DIR, f), { force: true });
        fs.rmSync(sockPath(info.key), { force: true });
        continue;
      }
      list.push({ key: info.key, name: info.name || profileOf(info.key)?.name || "Other profile" });
    } catch {}
  }
  return list;
}

// The RAM view's requests:
//   list   { self }        -> { self: { key, name }, others: [{ key, name, tabs | error }] }
//   unload { key, ids }    -> { done, errors }   (in that profile)
//   focus  { key, id }     -> true
async function request(action, input) {
  if (action === "list") {
    const profiles = others(input.self);
    const results = await Promise.all(
      profiles.map((p) => call(p.key, "tabs", {}).then((tabs) => ({ ...p, tabs }), (e) => ({ ...p, error: e.message })))
    );
    return { self: { key: input.self, name: profileOf(input.self)?.name || null }, others: results };
  }
  if (action === "unload") return call(input.key, "unload", { ids: input.ids || [] });
  if (action === "focus") return call(input.key, "focus", { id: input.id });
  throw new Error(`Unknown request ${action}`);
}

module.exports = { serve, reply, request };
