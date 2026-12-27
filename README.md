# masterlist.vimp.app

The public server list: the Cloudflare Worker `vimp-masterlist`, with the list in the KV namespace `vimp-masterlist`
(binding `SERVERS`).

| Endpoint | Who calls it |
|---|---|
| `POST /heartbeat` `{name, port, players, max_players, version, locked, address?, key?}` | Every public VI:MP server, about once a minute. The Worker checks the server is reachable on that port (once every 10 min) and keeps it for 120 s. |
| `GET /servers` (`?all=1` includes unverified) | The launcher (Servers > Public) and vimp.app. |
| `POST /online` `{id}` | An open launcher, every 2 minutes (see [Who is online](#who-is-online)). |

Each `/servers` entry: `{name, ip, port, players, max_players, version, verified, locked, official}`, official
servers first, then by players. Beside `servers`, the answer has `online`: how many people have VI:MP open.

Each heartbeat record is also kept as its KV key's metadata, so `/servers` is one KV `list()` with no `get` per
server, and each Cloudflare location reuses the answer for 5 s (`LIST_CACHE_S` in `src/worker.js`).

**Behind a proxy or tunnel:** a heartbeat with `address` (`host:port`) and `key` is listed at that address, its name resolved to IPv4, only when `http://<address>/info.json` says `"listingKey"` = SHA-256 of `key` (`src/listing.js`). Otherwise it is not listed at all.

**Official servers:** `official.json` lists them as `"ip:port"` (the address the server's heartbeat comes from).
Add or take one out there and push to `main`: it is live in about a minute. A server cannot mark itself official.

Released servers and launchers have `masterlist.vimp.app` built in: the hostname and these endpoints must keep
working as they are.

A push to `main` publishes it (`.github/workflows/deploy.yml`). Locally: `npx wrangler dev`.

## Who is online

`online` in `GET /servers` counts the launchers open right now, playing or not (`src/online.js`). Each one sends a
random `id` (32 hex digits) every 2 minutes while it, or a game it started, is open, and stops counting 4 and a half
minutes after its last one.

- **Anonymous:** the id is made each time the launcher opens and is not saved on the PC. Here it stays only in the
  memory of one Durable Object until it stops counting: it is never stored, and there is no IP, name or version beside it. The IP is only
  used to limit how often one address may call (`[[ratelimits]]` in `wrangler.toml`).
- **Never fewer than who is playing:** launchers from before this count do not send it, so `online` is at least the sum
  of `players`.
- **`online` is missing** for about 2 minutes after a deploy, while the memory fills again, or if the count fails. The
  list goes out all the same, and the launcher and vimp.app then show only servers and playing.

Anyone can send made-up ids, as anyone can announce a server with made-up players: it is a number to look at, not one to
decide anything on.

Tests: `node --test test/*.test.mjs` (the deploy runs them first).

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
