---
title: API and connections
description: What R:The Drive connects to, what is on by default, and how to read your data from other tools.
slug: /connections/
sidebar_label: API and connections
pagination_prev: null
pagination_next: api-access
---

# API and connections

R:The Drive needs one connection, your Rivian account. Everything else is optional.

## What the app connects to

| Connection | At first | What it is for |
| --- | --- | --- |
| [Rivian account](./guides/rivian-account.md) | You sign in | Read-only vehicle readings and charging history |
| [Claude or another assistant](./guides/claude-connector.md) | Off | Ask questions about your car. Read-only, with no locations, VIN or lock state |
| [Your own scripts and tools](./api-access.md) | Off | Read your data over HTTP with a read-only key |
| [Weather (Open-Meteo)](./guides/external-connections.md#weather-and-outside-temperature) | Off | Outside temperature on trips, from approximate locations |
| [Street maps (OpenFreeMap)](./guides/external-connections.md#basemaps) | Off | Map background behind your routes, through the private gateway |
| [Backups to S3-compatible storage](./guides/backup-and-restore.md) | Off | Encrypted copies away from your server |
| [Single sign-on (OIDC)](./guides/oidc-sso.md) | Off | Sign in with your own identity provider |

Address lookup, other map providers and remote artwork are blocked and cannot be turned on. [External connections](./guides/external-connections.md) has the full list, and [Privacy](./privacy.md) covers what each service receives.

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
