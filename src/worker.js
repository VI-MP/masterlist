// masterlist.vimp.app: the public server list. Servers POST /heartbeat, the launcher and vimp.app GET /servers.
// The list lives in the KV namespace bound as SERVERS (wrangler.toml); each entry expires 120 s after its last heartbeat.
// official.json: the "ip:port" of the servers the launcher marks OFFICIAL. Only this list says so (a server cannot
// claim it in its heartbeat); edit it and push to main to change it.
import { connect } from "cloudflare:sockets";
import officialList from "../official.json";

const OFFICIAL = new Set(officialList.map((a) => String(a).trim().toLowerCase()));

const CORS = {"access-control-allow-origin":"*","access-control-allow-methods":"GET,POST,OPTIONS","access-control-allow-headers":"content-type"};
const json = (o, s) => new Response(JSON.stringify(o), {status: s||200, headers: Object.assign({"content-type":"application/json; charset=utf-8","cache-control":"no-store"}, CORS)});
const clean = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, n);
const int = (v, lo, hi) => { v = Number(v); return Number.isInteger(v) && v >= lo && v <= hi ? v : null; };
async function reachable(ip, port) {
  try {
    const sock = connect({hostname: ip, port: port});
    const t = new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 3000));
    await Promise.race([sock.opened, t]);
    try { await sock.close(); } catch (e) {}
    return true;
  } catch (e) { return false; }
}
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, {status: 204, headers: CORS});
    if (url.pathname === "/heartbeat") {
      if (req.method !== "POST") return json({error: "use POST"}, 405);
      let b; try { b = await req.json(); } catch (e) { return json({error: "invalid json"}, 400); }
      const name = clean(b.name, 64), port = int(b.port, 1, 65535), players = int(b.players, 0, 1000);
      if (!name || port === null || players === null) return json({error: "need name, port, players"}, 400);
      const ip = req.headers.get("cf-connecting-ip") || "";
      if (!ip) return json({error: "no ip"}, 400);
      const key = "s:" + ip + ":" + port;
      const prev = await env.SERVERS.get(key, "json");
      let verified = prev && prev.verified && Date.now() - prev.checked < 600000;
      let checked = prev ? prev.checked : 0;
      if (!verified) { verified = await reachable(ip, port); checked = Date.now(); }
      const rec = {name, ip, port, players, max_players: int(b.max_players, 0, 1000), version: clean(b.version, 24), verified, locked: b.locked === true, checked, seen: Date.now()};
      await env.SERVERS.put(key, JSON.stringify(rec), {expirationTtl: 120});
      return json({ok: true, verified, ttl: 120});
    }
    if (url.pathname === "/servers") {
      const list = await env.SERVERS.list({prefix: "s:"});
      const all = url.searchParams.get("all") === "1";
      const out = [];
      for (const k of list.keys) {
        const r = await env.SERVERS.get(k.name, "json");
        if (r && (all || r.verified)) out.push({name: r.name, ip: r.ip, port: r.port, players: r.players, max_players: r.max_players, version: r.version, verified: r.verified, locked: r.locked === true, official: OFFICIAL.has((r.ip + ":" + r.port).toLowerCase())});
      }
      out.sort((a, b) => b.official - a.official || b.players - a.players);
      return json({servers: out});
    }
    if (url.pathname === "/") return json({service: "VI:MP masterlist", endpoints: ["POST /heartbeat", "GET /servers"]});
    return json({error: "not found"}, 404);
  }
};
