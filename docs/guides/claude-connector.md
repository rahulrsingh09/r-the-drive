---
title: Connect Claude
description: Give Claude read-only access to your car through a Cloudflare Access protected MCP Worker.
slug: /using-panda/claude-connector/
---

# Connect Claude to your R:The Drive

This guide connects Claude (or another MCP client) to your own R:The Drive so
it can read your car's state: battery, range, charging, schedules, health,
software updates, mileage, recent charging sessions and recent trips. It is
read-only. Claude can't unlock, start, move or change anything on the car or
in the app.

It assumes you already run R:The Drive in the cloud as in the
[cloud free tier guide](./cloud-free-tier.md):
the app on Northflank with `PANDA_REQUIRE_GATEWAY=true`, behind Cloudflare
Access. Everything here stays on the free tiers.

> [!WARNING]
> The read key and the gateway token are passwords. Never paste them into a
> chat (Claude included), an issue, a commit, a screenshot or a plain-text
> setting. Put them only in the app's own form and in Cloudflare as type
> **Secret**. If one leaks, revoke or rotate it at once.

## How it fits together

```
Claude ──OAuth──> Cloudflare Access (your email only)
                      │
                      ▼
               MCP Worker (r2-mcp) ── read key + gateway token ──> R:The Drive on Northflank
```

- **Cloudflare Access** signs you in once and lets only your email through.
- **The MCP Worker** checks that sign-in again, calls R:The Drive with a
  read-only key, and passes back only allowlisted fields. That includes the
  car's position and trip and charging places. No VIN, vehicle name, speed,
  heading, route, or lock, closure or alarm state ever
  leaves it.

## What you need

| Value | Where it comes from | Set it as |
| --- | --- | --- |
| Read key (`panda_…`) | R:The Drive, **Settings, API access** | Worker **Secret** `PANDA_API_KEY` |
| Gateway token | The `PANDA_GATEWAY_TOKEN` you set on the Northflank service (the same value your private gateway Worker uses) | Worker **Secret** `GATEWAY_TOKEN` |
| App address | Your Northflank service's public URL, for example `https://http--your-service--xxxx.code.run` | Worker variable `UPSTREAM_ORIGIN` |
| Access team address | Cloudflare Zero Trust **Settings**, your **Team domain**, for example `https://your-team.cloudflareaccess.com` | Worker variable `ACCESS_ISSUER` |
| Access audience tag | The Access application you make in step 3 | Worker variable `ACCESS_AUDIENCE` |
| Your email | The email you sign in with | Worker variable `ALLOWED_EMAILS` |

## 1. Make a read key

1. In R:The Drive, open **Settings, API access**.
2. Keep the name **Claude** (or type your own) and choose
   **Create read key**.
3. The key is shown **once**. Use **Copy key**. If your
   browser blocks copying, tap the key to select all of it and copy it yourself.
   Keep it on your clipboard for step 4 only.

Keys are read-only, work for one vehicle, and expire after one year. The same
card lists your active keys, when each was last used and when it expires.
**Revoke** stops a key at once.

## 2. Deploy the Worker

From the repository root:

```bash
pnpm install
pnpm --filter @panda/private-gateway build
cd apps/private-gateway
cp wrangler.mcp.example.json wrangler.mcp.json   # git-ignored
```

Edit `wrangler.mcp.json` and fill in `UPSTREAM_ORIGIN`, `ACCESS_ISSUER` and
`ALLOWED_EMAILS`. Leave `ACCESS_AUDIENCE` until step 3. Then deploy:

```bash
npx wrangler deploy --config wrangler.mcp.json
```

Note the address it prints, for example
`https://r2-mcp.your-subdomain.workers.dev`. Until the secrets are set, the
Worker answers "Vehicle MCP is not configured" and names the missing setting,
which is expected.

## 3. Protect it with Cloudflare Access

In Cloudflare Zero Trust, open **Access, Applications, Add an application,
Self-hosted**:

1. **Name:** for example `R2 MCP`.
2. **Destination:** the Worker's hostname, for example
   `r2-mcp.your-subdomain.workers.dev`, with no path.
3. **Policy:** Allow, Include, Emails, your email only.
4. **Login method:** any you use, such as One-time PIN.
5. **Advanced settings, Managed OAuth:** turn it on and set:
   - **Dynamic client registration:** on.
   - **Allowed redirect URIs:** `https://claude.ai/api/mcp/auth_callback` and
     `https://claude.com/api/mcp/auth_callback`.
   - **Allow localhost clients** and **Allow loopback clients:** off.
   - **Access token lifetime:** `15m`.
   - **Grant session duration:** `8760h` (one year). This is how long Claude
     stays signed in. The 15-minute access token renews in the background, so
     the usual browser sign-out doesn't affect the connector.
6. Save, then copy the application's **Audience (AUD) tag** into
   `ACCESS_AUDIENCE` in `wrangler.mcp.json` and deploy again.

## 4. Add the two secrets

In the Cloudflare dashboard, open **Workers & Pages, r2-mcp, Settings,
Variables and Secrets, Add**:

- `PANDA_API_KEY`: type **Secret**, paste the read key from step 1.
- `GATEWAY_TOKEN`: type **Secret**, paste your gateway token.

Pick **Secret**, not **Text**, for both. Paste the value exactly, with no
spaces, quotes or line breaks. Or from the terminal, which always stores them
as secrets:

```bash
npx wrangler secret put PANDA_API_KEY --config wrangler.mcp.json
npx wrangler secret put GATEWAY_TOKEN --config wrangler.mcp.json
```

Keep `UPSTREAM_ORIGIN` as a plain variable. It isn't a secret, and keeping it
visible makes it easy to check.

## 5. Add the connector in Claude

1. In Claude, open **Settings, Connectors, Add custom connector**.
2. **URL:** your Worker address with `/mcp` on the end, for example
   `https://r2-mcp.your-subdomain.workers.dev/mcp`.
3. Connect. A Cloudflare sign-in page opens. Sign in with your allowed email
   and approve.
4. Ask Claude something like "What's my car's charge and range?" To check the
   link to Rivian itself, ask it to run **get_connection_status**.

## Staying connected

- **Claude's sign-in** lasts as long as the grant session duration (one year
  above), then Claude asks you to sign in again.
- **The read key** lasts one year. Before it ends, make a new key in
  **Settings, API access**, update `PANDA_API_KEY`, and revoke the old key.
  Doing it on the same day you renew Claude's sign-in keeps it to one yearly
  chore. Keys made before this change keep their 90-day expiry.
- **The Rivian sign-in** inside R:The Drive needs renewing from time to time.
  `get_connection_status` shows the renewal date. When it needs attention,
  every tool's reply also carries a `rivian_connection` notice. Fix it in
  R:The Drive under **Settings, Rivian, Reconnect Rivian**.

## Free-tier limits

- Access checks every request before the Worker runs, so strangers never use
  up your Worker requests. Cloudflare Zero Trust is free for up to 50 users.
- The Worker refuses more than 10 tool calls a minute and 300 a day. Each call
  makes at most three small reads from your app. That's far below the Workers
  Free plan's 100,000 requests a day.
- It uses no KV, Durable Objects, D1, R2, Queues, cron triggers or AI, and logs
  are off, so nothing here can be billed.
- On Northflank it only sends read requests to the app you already run. It
  never changes the plan or adds resources.

## Troubleshooting

| What you see | Likely cause | Fix |
| --- | --- | --- |
| Claude says it couldn't connect, and you never saw a sign-in page | Wrong URL, or Managed OAuth or the Claude redirect URIs are missing | Check the URL ends in `/mcp` and step 3.5 |
| You signed in, but Claude still can't connect | The Worker says "not configured" and names the setting that is missing or malformed (never its value) | Fix that one setting. `UPSTREAM_ORIGIN` is your `https://…code.run` address with no path; `PANDA_API_KEY` starts with `panda_`; `GATEWAY_TOKEN` is 43 or more letters, digits, `-` or `_`. Stray spaces, line breaks and surrounding quotes are ignored |
| "Access denied" after signing in | Your email isn't in `ALLOWED_EMAILS`, or `ACCESS_AUDIENCE` doesn't match the application | Fix the variable and deploy again |
| "refused the integration key (PANDA_API_KEY)" | The read key expired, was revoked, or isn't one of yours | Make a new key in **Settings, API access** and update `PANDA_API_KEY` |
| "refused the Worker's gateway token" | `GATEWAY_TOKEN` doesn't match the app | Set it to the service's `PANDA_GATEWAY_TOKEN` |
| "The vehicle service is unavailable" | The app is asleep or restarting | Open the app, wait a minute and try again |
| `rivian_sign_in_needed` | R:The Drive is signed out of Rivian | **Settings, Rivian, Reconnect Rivian** |
| `car_data_not_updating` | R:The Drive stopped receiving data from the car, which may be out of signal. A sleeping car doesn't cause this | Wait, or open **Health** in R:The Drive if it lasts |
| `car_asleep: true` with older readings | The car is parked and asleep, which is normal | Nothing to fix. Readings update when it wakes |
| Tire pressures are called unverified | Rivian marks the tire readings as not valid (`invalid_sensor`) | Check the pressures in the car before relying on them |

Cloudflare's dashboard shows the Worker's request counts and status codes
under **Workers & Pages, r2-mcp, Metrics**, which helps tell these apart
without turning on logs.
