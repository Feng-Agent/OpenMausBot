// Records, in a test process, what the test waits for: server starts and stops, requests, sleeps by the line that asked.
const cp = require("node:child_process"), fs = require("node:fs"), path = require("node:path");
const out = process.env.WAITPROF_DIR; const t0 = performance.now(); const now = () => performance.now() - t0;
const rec = { spans: [] };
Error.stackTraceLimit = 30;
const site = () => { const lines = (new Error().stack || "").split("\n").slice(2); const l = lines.filter((x) => !/waitprof|node:internal|node_modules/.test(x))[0]; if (!l) return ""; const m = /([\w.-]+\.(?:ts|tsx|mjs|js)):(\d+)/.exec(l.replace(/\?[^:)]*/, "")); return m ? m[1] + ":" + m[2] : l.trim().slice(0, 80); };
const add = (kind, name, start, end) => rec.spans.push([kind, name, Math.round(start), Math.round(end)]);
const servers = new Map();
const realSpawn = cp.spawn;
cp.spawn = function (cmd, args, opts) {
  const child = realSpawn.apply(this, arguments);
  const list = Array.isArray(args) ? args : [];
  const entry = list.find((a) => typeof a === "string" && /(^|[\\/])index\.(ts|js)$/.test(a));
  if (entry) {
    const s = { start: now(), up: 0, killed: 0 }; servers.set(child, s);
    const kill = child.kill.bind(child);
    child.kill = (sig) => { s.killed ||= now(); s.sig ||= String(sig); return kill(sig); };
    child.once("exit", () => { if (s.killed) add("stop", s.sig, s.killed, now()); servers.delete(child); });
  }
  return child;
};
require("node:module").syncBuiltinESMExports();
const realFetch = globalThis.fetch;
globalThis.fetch = async function (url, init) {
  const u = new URL(typeof url === "string" ? url : url.url ?? String(url)); const start = now(); const where = site();
  const name = (init?.method ?? "GET") + " " + u.pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}|\b[a-z]*[-_]?[0-9a-f]{12,}\b/g, ":id");
  try {
    const r = await realFetch(url, init);
    if (r.ok && u.pathname.endsWith("/api/health")) for (const s of servers.values()) if (!s.up) { s.up = now(); add("start", "server", s.start, s.up); }
    return r;
  } finally { add("fetch", name + " @" + where, start, now()); }
};
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = Object.assign(function (fn, ms, ...rest) {
  if (!(ms >= 20) || typeof fn !== "function") return realTimeout(fn, ms, ...rest);
  const start = now(), where = site();
  if (!where) return realTimeout(fn, ms, ...rest);
  return realTimeout((...a) => { add("sleep", ms + "ms @" + where, start, now()); return fn(...a); }, ms, ...rest);
}, realTimeout);
const polls = [];
const poll = (real) => Object.assign(function (fn, options) {
  const p = { where: site(), start: now(), end: 0, calls: 0 }; polls.push(p);
  return real(async (...a) => { p.calls++; try { return await fn(...a); } finally { p.end = now(); } }, options);
}, real);
globalThis.__waitprof = { poll, test: (name, start, end) => add("test", name, start, end), now, dump: (file) => { for (const p of polls) add("poll", p.where, p.start, p.end || p.start); return fs.writeFileSync(path.join(out, path.basename(file) + "." + process.pid + ".json"), JSON.stringify(rec)); } };
