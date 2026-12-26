---
title: Run it in the cloud for free
description: Run R:The Drive around the clock on Northflank and Cloudflare free tiers.
slug: /getting-started/cloud-free-tier/
sidebar_label: Cloud free tier
---

# Run it in the cloud for free

R:The Drive can run in a managed cloud environment within Northflank and Cloudflare free-tier limits:

1. **Northflank Sandbox (`nf-compute-20`):** Deploy the unified container built from [`compose/Dockerfile`](../../compose/Dockerfile) alongside a TimescaleDB/PostgreSQL addon and Redis service, with `PANDA_REQUIRE_GATEWAY=true` and a shared gateway token enforcing edge authentication.
2. **Cloudflare Access + Private Gateway Worker:** Put [`apps/private-gateway`](../../apps/private-gateway/wrangler.example.json) in front of the Northflank origin on a `workers.dev` or custom domain protected by a Cloudflare Access email allowlist, injecting `X-Panda-Edge` only after RS256 Access JWT verification.
3. **Optional read-only MCP Worker for assistants:** Deploy [`apps/private-gateway/src/mcp-worker.mjs`](../../apps/private-gateway/wrangler.mcp.example.json) as its own Worker behind its own Cloudflare Access application (email allowlist, Managed OAuth) so Claude or another MCP client can read status, charging, schedules, health, mileage and trips for one vehicle. It returns only allowlisted fields (location yes; no VIN, vehicle name or lock state), caps itself far below the Workers Free plan, and keeps its read key and gateway token as Worker secrets. Follow [Connect Claude to your R:The Drive](./claude-connector.md) for step-by-step setup, and see [Integration API](../api-access.md#read-only-mcp-server-for-claude-and-other-assistants) for the details.
4. **Automatic `git push` deploys:** Enable [`.github/workflows/auto-deploy.yml`](../../.github/workflows/auto-deploy.yml) with a Northflank deploy webhook repository secret so pushes to `mainline` automatically trigger Northflank image builds and rollouts (skipping pure `*.md` / `docs/**` edits and `[skip nf]` commits).

Review [Private deployment architecture](../architecture/private-deployment.md) and [Deployment options](./deployment.md#deployment-options-and-moving-hosts) for full details.
