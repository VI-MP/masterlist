# masterlist.vimp.app

The public server list: the Cloudflare Worker `vimp-masterlist`, with the list in the KV namespace `vimp-masterlist`
(binding `SERVERS`).

| Endpoint | Who calls it |
|---|---|
| `POST /heartbeat` `{name, port, players, max_players, version, locked}` | Every public VI:MP server, about once a minute. The Worker checks the server is reachable on that port (once every 10 min) and keeps it for 120 s. |
| `GET /servers` (`?all=1` includes unverified) | The launcher (Servers > Public) and vimp.app. |

Each `/servers` entry: `{name, ip, port, players, max_players, version, verified, locked, official}`, official
servers first, then by players.

Each heartbeat record is also kept as its KV key's metadata, so `/servers` is one KV `list()` with no `get` per
server, and each Cloudflare location reuses the answer for 5 s (`LIST_CACHE_S` in `src/worker.js`).

**Official servers:** `official.json` lists them as `"ip:port"` (the address the server's heartbeat comes from).
Add or take one out there and push to `main`: it is live in about a minute. A server cannot mark itself official.

Released servers and launchers have `masterlist.vimp.app` built in: the hostname and these endpoints must keep
working as they are.

A push to `main` publishes it (`.github/workflows/deploy.yml`). Locally: `npx wrangler dev`.
