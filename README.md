# moot.ts

Team chat a small team hosts for itself: one program, one SQLite file, one folder of uploads.

This is **moot written for [Bun](https://bun.sh)**, compiled ahead of time to one file. The first moot is written in Rust and lives at
[helico-tech/moot](https://github.com/helico-tech/moot). Both follow the same [contract](docs/design/contract.md): the same operations,
events, tables, addresses and commands. The web app here started as a copy of moot's own, and the design pages are moot's too. The
server, the command line and the build are new. [What is different, and why](docs/bun.md).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/moot-dark.png">
  <img alt="A channel with a thread open beside it" src="docs/moot-light.png">
</picture>

## What it does

- Channels, private channels, direct messages and threads.
- Mentions, reactions, files, unread counts and notifications in the browser.
- Search in everything you can read.
- In the browser, on a desktop and on a phone, light and dark.
- Every action works the same from the browser, the command line, plain HTTP and MCP, so scripts and agents are users too.
- No other service, and no account anywhere else.

Small on purpose: see [what it does not build](docs/vision.md#not-building).

## Try it

A made-up team, all in memory and gone when it stops. You need [Bun](https://bun.sh) 1.4:

```sh
git clone https://github.com/helico-tech/moot.ts && cd moot.ts
bun install
bun run build
dist/moot serve --demo
```

Open http://127.0.0.1:8484 and sign in as `mia`, with the password `demo-team`.

`dist/moot` is the whole product. It needs neither Bun nor this folder, so copy it to where you want it. The
[releases](https://github.com/helico-tech/moot.ts/releases) have it ready made, for Linux and for a Mac with Apple silicon.
It is not signed by Apple. When you fetched it with a browser on a Mac, run `xattr -d com.apple.quarantine moot` once.

## Run it for your team

```sh
moot serve
```

It prints a link. Open it, name your workspace, make your account, and invite the others from the sidebar.

Everyone opens moot at one address, and an invite link has that address in it. So pick one that the others can reach, put HTTPS in front
of it, and tell moot: `MOOT_URL=https://chat.example.com moot serve`.

With Docker, [the compose file](deploy/compose/docker-compose.yml) runs moot behind Caddy, which gets the certificate:

```sh
echo MOOT_HOST=chat.example.com > .env      # beside docker-compose.yml
docker compose up --detach
docker compose exec moot moot setup-link
```

## Look after it

- **Backup:** `moot backup <new folder>`, also while it runs. [More](docs/design/release.md#backup)
- **Upgrade:** put the new program in the place of the old one and start it. It copies the database first. [More](docs/design/release.md#upgrades)
- **HTTPS:** Caddy, `tailscale serve` or a Cloudflare Tunnel. [More](docs/design/release.md#https-in-front), with a checklist
- **Nobody can get in:** `moot reset-link <handle>` on the server.

## Use it from a program

```sh
moot login https://chat.example.com
moot send general "The new rack is in."
moot find rack --json
moot watch --mentions                       # one JSON line for each message that is for you
```

- `moot help` says the rest. Every command that asks a server takes `--json`.
- HTTP: `POST /api/v1/message.send` with a token from Settings, Access tokens. All of it is in [openapi.json](docs/openapi.json).
- MCP: `https://chat.example.com/mcp`, with the same token.
- [Webhooks](docs/design/contract.md#8-webhooks), in and out.
- [A skill](skills/moot/SKILL.md) for Claude Code.

## Work on it

```sh
bun run dev      # the server on :8585 with demo data, built again on a change
bun run ci       # what must pass before a commit
bun run e2e      # the browser tests
```

Then read [AGENTS.md](AGENTS.md), [how it fits together](docs/architecture.md) and [what stands in place of what](docs/bun.md).
What changed is in [CHANGELOG.md](CHANGELOG.md).

## Security

Report a problem with GitHub's private form (Security, Report a vulnerability), not in an issue.

## Licence

[MIT](LICENSE-MIT) or [Apache-2.0](LICENSE-APACHE), as you choose. Contributions are under both.
