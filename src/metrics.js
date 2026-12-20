// What the masterlist adds to VI:MP's own metrics (the private page vimp.app/admin, in VI-MP/web). Both Workers share
// the D1 database bound as METRICS; without that binding everything here does nothing and the list works as before.
//
// - server_samples: every 5 minutes (the cron in wrangler.toml) one row per listed server: players, slots, version.
//   That gives players online over time, the daily peak and how many servers were up. Kept 180 days.
// - launcher_seen: one row per launcher per UTC day, the first time it asks for GET /servers that day. The launcher is
//   known only by a hash of the day, its IP and a secret (METRICS_SALT), so the same launcher cannot be followed from
//   one day to the next. Kept 2 days; the daily cron then leaves only the totals in `daily` (launchers, and launchers
//   per version).
// - daily: counters by day and name, shared with vimp.app (downloads through /download, Join links...).
//
// The tables are created here if missing (CREATE TABLE IF NOT EXISTS), the same statements as web's src/metrics.js.

export const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS server_samples (ts INTEGER NOT NULL, server TEXT NOT NULL, players INTEGER NOT NULL, max_players INTEGER, version TEXT, verified INTEGER NOT NULL)",
  "CREATE UNIQUE INDEX IF NOT EXISTS server_samples_ts ON server_samples (ts, server)",
  "CREATE TABLE IF NOT EXISTS launcher_seen (day TEXT NOT NULL, h TEXT NOT NULL, version TEXT, PRIMARY KEY (day, h)) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS daily (day TEXT NOT NULL, name TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, name)) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS gh_downloads (ts INTEGER PRIMARY KEY, n INTEGER NOT NULL, bytes INTEGER NOT NULL)",
];

const SAMPLES_KEEP_DAYS = 180;
const SEEN_KEEP_DAYS = 2;
const DAY_MS = 86400000;

export const day = (t) => new Date(t).toISOString().slice(0, 10);

let ready = null;
function schema(db) {
  if (!ready) ready = db.batch(SCHEMA.map((s) => db.prepare(s))).catch((e) => { ready = null; throw e; });
  return ready;
}

// Launchers already written in this isolate today, so a launcher that refreshes the list costs one write a day.
const seenHere = new Set();
let seenDay = "";

async function hash(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d).slice(0, 12)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// GET /servers from a launcher (User-Agent "VI-MP-launcher/<version>"). Called in waitUntil: it never slows the list.
export async function launcherSeen(env, req) {
  const db = env.METRICS;
  if (!db) return;
  const m = /^VI-MP-launcher\/([0-9A-Za-z.+-]{1,24})/.exec(req.headers.get("user-agent") || "");
  const ip = req.headers.get("cf-connecting-ip");
  if (!m || !ip) return;
  const today = day(Date.now());
  if (today !== seenDay) { seenHere.clear(); seenDay = today; }
  const h = await hash(today + "|" + ip + "|" + (env.METRICS_SALT || ""));
  if (seenHere.has(h)) return;
  seenHere.add(h);
  await schema(db);
  await db.prepare("INSERT OR IGNORE INTO launcher_seen (day, h, version) VALUES (?, ?, ?)").bind(today, h, m[1]).run();
}

// The cron: a sample of every server in the list, and once a day the launcher totals and the clean-up.
export async function sample(env, records, now) {
  const db = env.METRICS;
  if (!db) return;
  await schema(db);
  // On the 5-minute mark, so a cron that runs twice replaces its own sample instead of counting the players twice.
  const ts = Math.floor(now / 300000) * 300;
  const rows = records.filter(Boolean).map((r) => db.prepare(
    "INSERT OR REPLACE INTO server_samples (ts, server, players, max_players, version, verified) VALUES (?, ?, ?, ?, ?, ?)"
  ).bind(ts, r.ip + ":" + r.port, r.players | 0, r.max_players == null ? null : r.max_players, r.version || null, r.verified ? 1 : 0));
  // One row even with no server up, so the page can tell "0 players" from "no data".
  if (!rows.length) rows.push(db.prepare("INSERT OR REPLACE INTO server_samples (ts, server, players, max_players, version, verified) VALUES (?, '', 0, NULL, NULL, 0)").bind(ts));
  await db.batch(rows);
  await rollUp(db, now);
}

// Totals of each finished day in launcher_seen that has none yet, then the old rows go. Runs at every cron, so a
// missed one changes nothing; a day is counted once, after it has ended.
export async function rollUp(db, now) {
  const today = day(now);
  const { results } = await db.prepare("SELECT day, version, COUNT(*) AS n FROM launcher_seen WHERE day < ? AND day NOT IN (SELECT day FROM daily WHERE name = 'launchers') GROUP BY day, version").bind(today).all();
  const totals = {};
  const stmts = [];
  for (const r of results) {
    totals[r.day] = (totals[r.day] || 0) + r.n;
    stmts.push(db.prepare("INSERT OR REPLACE INTO daily (day, name, n) VALUES (?, ?, ?)").bind(r.day, "launcher_v:" + (r.version || "?"), r.n));
  }
  for (const [d, n] of Object.entries(totals)) stmts.push(db.prepare("INSERT OR REPLACE INTO daily (day, name, n) VALUES (?, 'launchers', ?)").bind(d, n));
  stmts.push(db.prepare("DELETE FROM launcher_seen WHERE day < ?").bind(day(now - SEEN_KEEP_DAYS * DAY_MS)));
  stmts.push(db.prepare("DELETE FROM server_samples WHERE ts < ?").bind(Math.floor((now - SAMPLES_KEEP_DAYS * DAY_MS) / 1000)));
  await db.batch(stmts);
}
