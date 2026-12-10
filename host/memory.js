// How much memory the browser running Lumen uses, read from macOS for the RAM view.
// The browser starts the router itself, so the browser's main process is our parent
// and its helpers (tabs, GPU, network, ...) are the parent's other children.
// Sizes are the memory footprint Activity Monitor shows (top's MEM column).

const { execFile } = require("child_process");
const os = require("os");

const run = (cmd, args) =>
  new Promise((resolve, reject) =>
    execFile(cmd, args, { maxBuffer: 16 << 20, timeout: 8000 }, (err, out) => (err ? reject(err) : resolve(out)))
  );

// top's MEM values: "563M", "8785K", "1.2G", "512B", sometimes with a trailing + or -.
function bytes(text) {
  const m = /^([\d.]+)([BKMG])?/.exec(text);
  return m ? parseFloat(m[1]) * { B: 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3 }[m[2] || "B"] : 0;
}

function kind(args) {
  if (args.includes("--type=renderer")) return args.includes("--extension-process") ? "extensions" : "tabs";
  if (args.includes("--type=gpu-process")) return "gpu";
  return "other";
}

// "/Applications/Dia.app/Contents/MacOS/Dia" → "Dia"
const appName = (args) => /\/([^/]+)\.app\/Contents\/MacOS\//.exec(args)?.[1] || args.split(" ")[0].split("/").pop();

async function usage() {
  if (process.platform !== "darwin") throw new Error("The RAM view reads memory from macOS, so it only works on a Mac.");
  const main = process.ppid;
  const kinds = new Map(); // pid -> tabs | extensions | gpu | app | other
  let mainArgs = "";
  for (const line of (await run("ps", ["-axo", "pid=,ppid=,args="])).split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (!m) continue;
    const [pid, ppid, args] = [Number(m[1]), Number(m[2]), m[3]];
    if (pid === main) {
      mainArgs = args;
      kinds.set(pid, "app");
    } else if (ppid === main && pid !== process.pid) {
      kinds.set(pid, kind(args)); // the router itself is Lumen's, not the browser's
    }
  }
  if (!mainArgs || ![...kinds.values()].includes("tabs")) throw new Error("The router wasn't started by a browser, so there's nothing to measure.");

  const parts = { tabs: 0, app: 0, gpu: 0, extensions: 0, other: 0 };
  let tabProcesses = 0;
  for (const line of (await run("top", ["-l", "1", "-stats", "pid,mem"])).split("\n")) {
    const m = /^\s*(\d+)\s+(\S+)\s*$/.exec(line);
    const k = m && kinds.get(Number(m[1]));
    if (!k) continue;
    parts[k] += bytes(m[2]);
    if (k === "tabs") tabProcesses++;
  }
  // The share of RAM macOS considers free (what memory_pressure reports).
  const freePercent = Number(await run("sysctl", ["-n", "kern.memorystatus_level"]).catch(() => "")) || null;

  return {
    browser: appName(mainArgs),
    total: Object.values(parts).reduce((a, b) => a + b, 0),
    parts,
    processes: kinds.size,
    tabProcesses,
    systemTotal: os.totalmem(),
    freePercent,
    at: Date.now(),
  };
}

module.exports = { usage };
