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

## Metrics

The masterlist also feeds VI:MP's private metrics page, vimp.app/admin (VI-MP/web, `src/metrics.js` there). Both
Workers share the D1 database `vimp-metrics`, bound as `METRICS`. This Worker writes (`src/metrics.js`):

- **Every 5 minutes** (the cron in `wrangler.toml`), one row per server in the list: players, slots, version and
  whether it is reachable. That gives players online over time, the peaks and the servers that were up. Kept 180 days.
- **Launchers:** the first `GET /servers` of a day from a launcher (User-Agent `VI-MP-launcher/<version>`) is one
  row, keyed by a hash of the UTC day, the IP and the secret `METRICS_SALT`. The IP itself is never stored, and the
  hash changes every day, so a launcher cannot be followed from one day to the next. After the day ends only the
  totals stay (launchers, and launchers per version); the rows go after 2 days.

Without the `METRICS` binding none of this runs and the list works exactly as before. To turn it on, once:

1. `npx wrangler d1 create vimp-metrics`, and put its id in the commented `[[d1_databases]]` block of
   `wrangler.toml` here and in VI-MP/web (the same database in both).
2. `npx wrangler secret put METRICS_SALT` with any long random text (never in this repo).

The tables create themselves on the first write.
