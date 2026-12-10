#!/usr/bin/env node
// The Chromium browsers on this Mac, found by their data folders instead of a list of
// names, so the router can be registered with any of them: Chrome, Dia, Arc, Ardia,
// Brave, Edge, Vivaldi, or one that comes out next month.
//
// A Chromium browser keeps its data in a "user data" folder under Application Support:
// a "Local State" file whose profile.info_cache lists the profiles, each a folder with
// "Preferences". The browser reads native messaging hosts from that folder's
// "NativeMessagingHosts". Electron apps don't list profiles there, but NW.js and CEF
// apps (games, launchers) do, so a folder only counts once one of its profiles has
// extensions ("Extensions" or "Local Extension Settings", which loading Lumen itself
// creates), or when it's a browser known by name that may have none yet.
//
//   node browsers.js                     list them
//   node browsers.js register <launcher> write the router's manifest into each

const fs = require("fs");
const os = require("os");
const path = require("path");

const HOST_NAME = "com.lumen.router";
const EXTENSION_ID = "fndhgaclkabpgpmigidbibafjaijeglj"; // fixed by the "key" in extension/manifest.json
const SUPPORT = process.env.LUMEN_SUPPORT_DIR || path.join(os.homedir(), "Library", "Application Support");
const MAX_DEPTH = 3; // browsers sit 1–2 folders deep ("Vivaldi", "Google/Chrome"); one more for safety
const EXTENSION_FOLDERS = ["Extensions", "Local Extension Settings"];

// Browsers registered even before they have an extension, with friendlier names.
const KNOWN = {
  "Google/Chrome": "Chrome",
  "Google/Chrome Beta": "Chrome Beta",
  "Google/Chrome Dev": "Chrome Dev",
  "Google/Chrome Canary": "Chrome Canary",
  Chromium: "Chromium",
  "Dia/User Data": "Dia",
  "Arc/User Data": "Arc",
  "com.ardia.browser/Chromium": "Ardia",
  "BraveSoftware/Brave-Browser": "Brave",
  "Microsoft Edge": "Edge",
  Vivaldi: "Vivaldi",
  "com.operasoftware.Opera": "Opera",
};

// Any other browser is named by the last meaningful word of its folder:
// "BraveSoftware/Brave-Browser-Beta" → "Brave Browser Beta", "net.imput.helium" → "Helium",
// "com.example.browser/User Data" → "Example".
const GENERIC = /^(user data|chromium|browser|app|desktop|mac|macos|com|org|net|io|dev|co)$/i;
function nameOf(rel) {
  if (KNOWN[rel]) return KNOWN[rel];
  const parts = rel.split("/");
  const words = parts.flatMap((p, i) => (i === 0 && /^[a-z]+\.[^.]+\./i.test(p) ? p.split(".") : [p]));
  const word = [...words].reverse().find((w) => !GENERIC.test(w)) || parts[0];
  return (word[0].toUpperCase() + word.slice(1)).replace(/-/g, " ");
}

function profilesOf(dir) {
  let cache;
  try {
    cache = JSON.parse(fs.readFileSync(path.join(dir, "Local State"), "utf8")).profile?.info_cache;
  } catch {
    return [];
  }
  if (!cache || typeof cache !== "object") return [];
  return Object.keys(cache)
    .filter((p) => fs.existsSync(path.join(dir, p, "Preferences")))
    .map((p) => ({ dir: p, name: cache[p]?.name || p }));
}

const hasExtensions = (dir, profiles) =>
  profiles.some((p) => EXTENSION_FOLDERS.some((f) => fs.existsSync(path.join(dir, p.dir, f))));

// [{ dir, rel, name, profiles: [{ dir, name }] }], sorted by name.
function find(root = SUPPORT) {
  const found = [];
  const walk = (dir, depth) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return; // unreadable (permissions) or gone
    }
    if (depth > 0 && entries.some((e) => e.name === "Local State" && e.isFile())) {
      const rel = path.relative(root, dir);
      const profiles = profilesOf(dir);
      if (profiles.length && (KNOWN[rel] || hasExtensions(dir, profiles))) found.push({ dir, rel, name: nameOf(rel), profiles });
      return; // a user data folder's subfolders are its profiles, not more apps
    }
    if (depth === MAX_DEPTH) return;
    for (const e of entries) if (e.isDirectory() && !e.name.startsWith(".")) walk(path.join(dir, e.name), depth + 1);
  };
  walk(root, 0);
  return found.sort((a, b) => a.name.localeCompare(b.name) || a.rel.localeCompare(b.rel));
}

function manifest(launcher) {
  const body = {
    name: HOST_NAME,
    description: "Lumen local model router",
    path: launcher,
    type: "stdio",
    allowed_origins: [`chrome-extension://${EXTENSION_ID}/`],
  };
  return JSON.stringify(body, null, 2) + "\n";
}

// Writes <user data>/NativeMessagingHosts/com.lumen.router.json for every browser found.
// Returns them, each with an error if its folder couldn't be written.
function register(launcher, root = SUPPORT) {
  return find(root).map((b) => {
    try {
      const hosts = path.join(b.dir, "NativeMessagingHosts");
      fs.mkdirSync(hosts, { recursive: true });
      fs.writeFileSync(path.join(hosts, `${HOST_NAME}.json`), manifest(launcher));
      return b;
    } catch (e) {
      return { ...b, error: e.message };
    }
  });
}

module.exports = { find, register, nameOf, HOST_NAME, EXTENSION_ID };

if (require.main === module) {
  const [command, launcher] = process.argv.slice(2);
  if (command === "register") {
    if (!launcher) {
      console.error("Usage: node browsers.js register <path to lumen-host>");
      process.exit(2);
    }
    const results = register(launcher);
    for (const b of results) console.log(b.error ? `✗ ${b.name}: ${b.error}` : `✓ ${b.name}`);
    process.exit(results.some((b) => !b.error) ? 0 : 1);
  } else if (!command || command === "list") {
    const browsers = find();
    for (const b of browsers) console.log(`${b.name}\t${b.rel}\t${b.profiles.map((p) => p.name).join(", ")}`);
    process.exit(browsers.length ? 0 : 1);
  } else {
    console.error("Usage: node browsers.js [list | register <path to lumen-host>]");
    process.exit(2);
  }
}
