<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/readme/logo-lockup-dark.png" />
    <img src="./docs/assets/readme/logo-lockup-light.png" alt="R:The Drive" width="180" />
  </picture>

  <h1>R:The Drive</h1>

  <p><strong>Your Rivian. Your history. Your server.</strong></p>

  <p>A private, self-hosted app that shows how your Rivian drives, charges and rests. Read-only, with no tracking.</p>

  <p>
    <a href="https://rahulrsingh09.github.io/r-the-drive/"><strong>Read the docs</strong></a> ·
    <a href="https://rahulrsingh09.github.io/r-the-drive/docs/overview/features/">Tour</a> ·
    <a href="https://rahulrsingh09.github.io/r-the-drive/docs/getting-started/">Install</a> ·
    <a href="https://rahulrsingh09.github.io/r-the-drive/docs/connections/">API and connections</a>
  </p>

  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/screens/now-desktop-dark.webp" />
    <img src="./docs/assets/screens/now-desktop-light.webp" alt="The Now page, with sample data" width="100%" />
  </picture>
</div>

## Quick start

On a Docker host with Git, Python 3 and Docker Compose v2, behind an authenticated HTTPS gateway that forwards to `127.0.0.1:8080`:

```bash
git clone https://github.com/rahulrsingh09/r-the-drive.git && cd r-the-drive
python3 scripts/deploy.py --project r-the-drive --origin https://drive.yourdomain.com
```

Other ways to run it: [cloud free tier](https://rahulrsingh09.github.io/r-the-drive/docs/getting-started/cloud-free-tier/), [Synology](https://rahulrsingh09.github.io/r-the-drive/docs/getting-started/synology/), or [local development and Codespaces](https://rahulrsingh09.github.io/r-the-drive/docs/development/).

## Ask Claude about your car (MCP)

R:The Drive includes a small [MCP](https://modelcontextprotocol.io) server, so Claude or another assistant can answer questions like "What's my range?" or "How much did I charge this week?". It covers status, live charging, schedules, health, software, mileage, recent charges and recent trips.

It is read-only and runs on Cloudflare's free tier behind your own sign-in. It can tell you where the car is and where trips and charges happened, but never returns the VIN, the car's name or lock state. [What it can read](https://rahulrsingh09.github.io/r-the-drive/docs/connections/#ask-claude-about-your-car-mcp) · [Set it up](https://rahulrsingh09.github.io/r-the-drive/docs/using-panda/claude-connector/)

## For AI agents

- Reading the docs: start at [`llms.txt`](https://rahulrsingh09.github.io/r-the-drive/llms.txt), which links a Markdown version of every page.
- Changing the code: start with [`AGENTS.md`](./AGENTS.md). The Markdown source of the docs is in [`docs/`](./docs/index.md).

## License

[GPL-3.0-only](./LICENSE). See [Notices](./NOTICE.md) for attribution, and [Security](./SECURITY.md) to report a vulnerability.
