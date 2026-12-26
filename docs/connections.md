---
title: API and connections
description: What R:The Drive connects to, what is on by default, and how to read your data from other tools.
slug: /connections/
sidebar_label: API and connections
pagination_prev: null
pagination_next: api-access
---

# API and connections

R:The Drive needs one connection, your Rivian account. You can turn everything else off.

## What the app connects to

| Connection | At first | What it is for |
| --- | --- | --- |
| [Rivian account](./guides/rivian-account.md) | You sign in | Read-only vehicle readings and charging history |
| [Claude or another assistant (MCP)](./guides/claude-connector.md) | Off | Ask questions about your car, including where it is. Read-only, with no VIN or lock state |
| [Your own scripts and tools](./api-access.md) | Off | Read your data over HTTP with a read-only key |
| [Weather (Open-Meteo)](./guides/external-connections.md#weather-and-outside-temperature) | Off | Outside temperature on trips, from approximate locations |
| [Street maps](./guides/external-connections.md#basemaps) | On | Map background behind your routes, fetched by your server. MapTiler if you add a key, otherwise OpenFreeMap |
| [Backups to S3-compatible storage](./guides/backup-and-restore.md) | Off | Encrypted copies away from your server |
| [Single sign-on (OIDC)](./guides/oidc-sso.md) | Off | Sign in with your own identity provider |

Address lookup is blocked and cannot be turned on. [External connections](./guides/external-connections.md) has the full list, and [Privacy](./privacy.md) covers what each service receives.

## Ask Claude about your car (MCP)

R:The Drive includes a small [Model Context Protocol](https://modelcontextprotocol.io) server. Once it is connected, you can ask Claude things like "Is my car charging?" or "How efficient were my drives this week?".

| Tool | What it answers |
| --- | --- |
| `get_connection_status` | Is the app still signed in to Rivian, and is the data fresh? |
| `get_vehicle_status` | Battery, range, charge limit, odometer, plug state, tire pressures, warnings and where the car is |
| `get_live_charging_session` | Power, energy added, time left and price of the charge in progress |
| `get_charging_schedule` | The scheduled charging window |
| `get_departure_schedules` | Ready-by times and cabin preconditioning |
| `get_vehicle_health` | 12V battery, temperature events, tires and software history |
| `get_software_update` | Installed version and any available update |
| `get_mileage` | Odometer, range and battery capacity over recent days |
| `get_recent_charging_sessions` | When, where, how much, charger type and cost |
| `get_recent_trips` | When, where from and to, distance, duration and efficiency |

- **Read-only:** it has no commands. It cannot unlock, start or change anything.
- **Private:** it returns the car's current position and the places and addresses of trips and charging sessions, because only you can sign in to it. It never returns the VIN, the vehicle name, speed, heading, routes, or lock, door or alarm state.
- **Yours:** it runs as your own Cloudflare Worker, on the free plan, behind a sign-in that allows only your email.

[Connect Claude](./guides/claude-connector.md) has the setup steps. The [Integration API](./api-access.md#read-only-mcp-server-for-claude-and-other-assistants) page has the technical details.

## Read your data with the API

1. In the app, open **Settings > API access** and create a key. It is shown once, works for one vehicle, and can only read.
2. Send it as a bearer token to your own address:

   ```bash
   curl -H "Authorization: Bearer $PANDA_KEY" https://drive.example.com/v1/api/catalog
   ```

   The catalog lists every endpoint the key can read. If your address sits behind a sign-in gateway such as Cloudflare Access, the request must get through that gateway too.

3. Pick an endpoint. These are the ones most people start with:

| You want | Endpoint |
| --- | --- |
| Your vehicle's ID | `GET /v1/vehicles` |
| Battery, range and current state | `GET /v1/vehicles/{id}/status` |
| Recent trips | `GET /v1/trips` |
| Charging sessions | `GET /v1/charging` |
| Battery level over time | `GET /v1/battery/soc` |
| Battery lost while parked | `GET /v1/vehicles/{id}/parked-energy` |

The [Integration API](./api-access.md) page has every endpoint, limits, key rotation and examples.

## Treat keys as passwords

A key can read your trips and locations. Keep it in a secret store, never in a chat, commit or screenshot, and revoke it in **Settings > API access** if it leaks.

## For AI agents

Every page of this site also exists as plain Markdown: drop the final `/` from its address and add `.md`. The full index is at [`llms.txt`](https://rahulrsingh09.github.io/r-the-drive/llms.txt). Agents changing the code should start with [`AGENTS.md`](../AGENTS.md).
