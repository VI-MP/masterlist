// How many people have VI:MP open right now, playing or not. The launcher sends POST /online {"id"} every 2 minutes
// while it (or a game it started) is open; an id not heard from for KEEP_MS no longer counts.
//
// The id is random, made each time the launcher opens and never saved on the PC. It is kept only here, in this
// object's memory, and gone minutes after the launcher closes: it is never stored, and no IP, name or version is kept with it.
// That is why it is a Map and not a table (a Durable Object's SQLite keeps 30 days of history to restore from).
import { DurableObject } from "cloudflare:workers";

export const EVERY_MS = 120000;
// Two missed pings and a little more: one lost request does not take anyone out of the count.
export const KEEP_MS = 270000;
const AWAKE_MS = 30000;
// Far above any real number: a flood of made-up ids stops here.
const MAX = 50000;

export const validId = (id) => typeof id === "string" && /^[0-9a-f]{32}$/.test(id);

// The counting itself, apart from Cloudflare's class so it can be tested with a clock.
export class Counter {
  constructor(now) { this.started = now; this.seen = new Map(); }
  ping(id, now) {
    if (this.seen.has(id) || this.seen.size < MAX) this.seen.set(id, now);
  }
  // null until every open launcher has had time to say so: the memory starts empty after a deploy.
  count(now) {
    for (const [id, at] of this.seen) if (now - at > KEEP_MS) this.seen.delete(id);
    return now - this.started < EVERY_MS + 10000 ? null : this.seen.size;
  }
}

export class Online extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.counter = new Counter(Date.now());
  }
  // Cloudflare drops an object left alone, and its memory with it: after 10 s when nothing is pending, after about a
  // minute otherwise. Two pings can be further apart than that, so while someone is in, a timer stays pending and an
  // alarm calls the object every AWAKE_MS. The alarm's time is all that is ever stored.
  async ping(id) {
    this.counter.ping(id, Date.now());
    if (!this.timer) { this.timer = setInterval(() => {}, AWAKE_MS); await this.ctx.storage.setAlarm(Date.now() + AWAKE_MS); }
  }
  async alarm() {
    this.counter.count(Date.now());
    if (this.counter.seen.size) { await this.ctx.storage.setAlarm(Date.now() + AWAKE_MS); return; }
    clearInterval(this.timer);
    this.timer = null;
  }
  count() { return this.counter.count(Date.now()); }
}

const counter = (env) => env.ONLINE.get(env.ONLINE.idFromName("all"));

export const ping = (env, id) => counter(env).ping(id);

// The count for GET /servers, or null when it is not known. It never holds the list up for more than a second.
export async function count(env) {
  if (!env.ONLINE) return null;
  const late = new Promise((ok) => setTimeout(() => ok(null), 1000));
  return Promise.race([counter(env).count().catch(() => null), late]);
}

// Who plays has VI:MP open too, but launchers from before this count do not say so: never fewer than who is playing.
export const atLeast = (online, servers) => (online === null ? null : Math.max(online, servers.reduce((n, s) => n + (s.players | 0), 0)));
