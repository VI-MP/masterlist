// masterlist.vimp.app: the public server list. Servers POST /heartbeat, the launcher and vimp.app GET /servers.
// The list lives in the KV namespace bound as SERVERS (wrangler.toml); each entry expires 120 s after its last heartbeat.
// official.json: the "ip:port" of the servers the launcher marks OFFICIAL. Only this list says so (a server cannot
// claim it in its heartbeat); edit it and push to main to change it.
import { connect } from "cloudflare:sockets";
import officialList from "../official.json";
import { ipv4, parseAddress, proves, sha256hex } from "./listing.js";
import { launcherSeen, sample } from "./metrics.js";
import { atLeast, count, ping, validId } from "./online.js";
export { Online } from "./online.js";

const OFFICIAL = new Set(officialList.map((a) => String(a).trim().toLowerCase()));

const CORS = {"access-control-allow-origin":"*","access-control-allow-methods":"GET,POST,OPTIONS","access-control-allow-headers":"content-type"};
const json = (o, s) => new Response(JSON.stringify(o), {status: s||200, headers: Object.assign({"content-type":"application/json; charset=utf-8","cache-control":"no-store"}, CORS)});
const clean = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, n);
const int = (v, lo, hi) => { v = Number(v); return Number.isInteger(v) && v >= lo && v <= hi ? v : null; };
// How long a /servers answer is reused at each Cloudflare location. Heartbeats come once a minute, so a few seconds
// of reuse changes nothing a player sees, and a burst of launchers and page loads costs one KV list instead of many.
const LIST_CACHE_S = 5;
// A /servers entry, from a heartbeat record (the KV value, or the same record kept as the key's metadata).
const entry = (r) => ({name: r.name, ip: r.ip, port: r.port, players: r.players, max_players: r.max_players, version: r.version, verified: r.verified, locked: r.locked === true, official: OFFICIAL.has((r.ip + ":" + r.port).toLowerCase())});
async function reachable(ip, port) {
  try {
    const sock = connect({hostname: ip, port: port});
    const t = new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 3000));
    await Promise.race([sock.opened, t]);
    try { await sock.close(); } catch (e) {}
    return true;
  } catch (e) { return false; }
}
// Every heartbeat record in the list (expired ones are already gone from KV).
async function records(env) {
  const keys = [];
  let cursor;
  do {
    const page = await env.SERVERS.list({prefix: "s:", cursor});
    keys.push(...page.keys);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  // A key written before records were kept as metadata has none: read those few in parallel, not one by one.
  return Promise.all(keys.map((k) => k.metadata || env.SERVERS.get(k.name, "json").catch(() => null)));
}
export default {
  // The cron (wrangler.toml): a sample of the list for VI:MP's metrics (src/metrics.js). Nothing without METRICS.
  async scheduled(event, env, ctx) {
    if (!env.METRICS) return;
    await sample(env, await records(env), event.scheduledTime || Date.now());
  },
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, {status: 204, headers: CORS});
    if (url.pathname === "/heartbeat") {
      if (req.method !== "POST") return json({error: "use POST"}, 405);
      let b; try { b = await req.json(); } catch (e) { return json({error: "invalid json"}, 400); }
      const name = clean(b.name, 64), port = int(b.port, 1, 65535), players = int(b.players, 0, 1000);
      if (!name || port === null || players === null) return json({error: "need name, port, players"}, 400);
      let ip = req.headers.get("cf-connecting-ip") || "", listed = port, proof;
      if (!ip) return json({error: "no ip"}, 400);
      // A server behind a proxy or tunnel names its public address (src/listing.js). Never fall back to the
      // heartbeat's IP: that is the one the owner is hiding.
      let address;
      if (b.address !== undefined) {
        address = parseAddress(b.address);
        ip = address && typeof b.key === "string" ? await ipv4(address.host).catch(() => null) : null;
        if (!ip) return json({ok: false, error: "bad address"});
        listed = address.port;
        proof = await sha256hex(b.key);
      }
      const key = "s:" + ip + ":" + listed;
      const prev = await env.SERVERS.get(key, "json");
      let verified = prev && prev.verified && prev.proof === proof && Date.now() - prev.checked < 600000;
      let checked = prev ? prev.checked : 0;
      if (!verified) {
        verified = address ? await proves(connect, ip, listed, address.host, proof) : await reachable(ip, listed);
        checked = Date.now();
      }
      if (address && !verified) return json({ok: false, error: "address not verified"});
      const rec = {name, ip, port: listed, proof, players, max_players: int(b.max_players, 0, 1000), version: clean(b.version, 24), verified, locked: b.locked === true, checked, seen: Date.now()};
      // The record goes in the value and in the key's metadata too: list() returns the metadata, so GET /servers reads
      // the whole list in one call instead of one KV get per server (each up to a few hundred ms on a cold location).
      await env.SERVERS.put(key, JSON.stringify(rec), {expirationTtl: 120, metadata: rec});
      return json({ok: true, verified, ttl: 120});
    }
    // An open launcher says so (src/online.js). Its IP only limits how often: it is not kept.
    if (url.pathname === "/online") {
      if (req.method !== "POST") return json({error: "use POST"}, 405);
      let b; try { b = await req.json(); } catch (e) { return json({error: "invalid json"}, 400); }
      if (!b || !validId(b.id)) return json({error: "need id"}, 400);
      const { success } = await env.ONLINE_LIMIT.limit({key: req.headers.get("cf-connecting-ip") || ""});
      if (!success) return json({error: "too many"}, 429);
      await ping(env, b.id);
      return json({ok: true});
    }
    if (url.pathname === "/servers") {
      ctx.waitUntil(launcherSeen(env, req).catch((e) => console.log("metrics: " + e)));
      const all = url.searchParams.get("all") === "1";
      const cache = caches.default;
      const cacheKey = new Request(url.origin + "/servers" + (all ? "?all=1" : ""));
      const hit = await cache.match(cacheKey);
      if (hit) return new Response(hit.body, {status: 200, headers: json({}).headers});
      const [recs, open] = await Promise.all([records(env), count(env)]);
      const out = recs.filter((r) => r && (all || r.verified)).map(entry);
      out.sort((a, b) => b.official - a.official || b.players - a.players);
      const online = atLeast(open, out);
      const res = json(online === null ? {servers: out} : {servers: out, online});
      const stored = new Response(res.clone().body, {headers: {"content-type": "application/json; charset=utf-8", "cache-control": "max-age=" + LIST_CACHE_S}});
      ctx.waitUntil(cache.put(cacheKey, stored));
      return res;
    }
    if (url.pathname === "/") return json({service: "VI:MP masterlist", endpoints: ["POST /heartbeat", "GET /servers", "POST /online"]});
    return json({error: "not found"}, 404);
  }
};
