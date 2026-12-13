# masterlist.vimp.app

The public server list: the Cloudflare Worker `vimp-masterlist`, with the list in the KV namespace `vimp-masterlist`
(binding `SERVERS`).

| Endpoint | Who calls it |
|---|---|
| `POST /heartbeat` `{name, port, players, max_players, version, locked}` | Every public VI:MP server, about once a minute. The Worker checks the server is reachable on that port (once every 10 min) and keeps it for 120 s. |
| `GET /servers` (`?all=1` includes unverified) | The launcher (Servers > Public) and vimp.app. |

Released servers and launchers have `masterlist.vimp.app` built in: the hostname and these endpoints must keep
working as they are.

A push to `main` publishes it (`.github/workflows/deploy.yml`). Locally: `npx wrangler dev`.
