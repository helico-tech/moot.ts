# moot.ts — instructions for agents

moot, a team chat that a small team hosts for itself, written for Bun and compiled ahead of time to one binary. It keeps
the contract of [moot](https://github.com/helico-tech/moot) (Rust): the same operations, events, database, routes and
command line. Read [docs/architecture.md](docs/architecture.md), then [docs/design/contract.md](docs/design/contract.md)
for the server and [docs/design/ui.md](docs/design/ui.md) for the web app. Where these pages name Rust crates, Vite,
Vitest or `just`, read [docs/bun.md](docs/bun.md) for what stands in their place here.

```sh
bun install
bun run dev      # the server on :8585 with demo data, rebuilt on a change
bun run build    # dist/moot: bytecode, with the web app inside
bun run ci       # tsc, the generated files, the build, all tests
bun run e2e      # Playwright against the compiled binary
bun run shots    # every screen into dist/shots, with the UX scan
bun run gen      # docs/openapi.json
```

| Path | What |
|---|---|
| `src/api` | the operation table (`ops.ts`), the types, the schemas, the OpenAPI document; no I/O |
| `src/server` | `store.ts` and `store/` (the only SQL), `ops/` (one file per noun), events, auth, files, push, webhooks, http, mcp |
| `src/cli` | the commands; an operation's command is made from the table |
| `web` | the React app. `@/` is `web/src`, `#api/` is `src/api` (types only: import with `import type`) |
| `scripts` | build, dev, gen, speed |
| `test` | server, contract, CLI and MCP tests (`bun test`); a web unit test sits beside its file |
| `e2e` | Playwright; `e2e/shots` photographs and scans every screen |

## Rules

- **Everything is an operation.** One row in `src/api/ops.ts` and one handler. HTTP, OpenAPI, MCP, the CLI and the web app's
  types come from that row.
- **Events out.** An operation that changes data other people see writes its events in the same transaction.
- **Only `store` has SQL.** User input reaches SQL only as bound parameters.
- **Bun only.** `bun:sqlite`, `Bun.serve`, `Bun.password`, `Bun.build`, `bun test`, Web Crypto. The server and the CLI have no
  dependency from npm; the packages in `package.json` are for the web app and the tests.
- **Hostile input.** Bodies, files, links, tokens and message text. Bad input gets an error of the contract, never a 500.
- **Check who is asking** in every handler.
- **The web app is thin.** It reads the query cache, which events patch (`web/src/api/events.ts`), and calls operations. Components come
  from `components/ui/`; colours, type and spacing from tokens. The page's CSP forbids inline styles in HTML and `<style>`.
- Times are UTC Unix milliseconds. Ids are integers. A made-up key looks made up: `moot_not-a-real-token`.
- A shortcut says so: `// shortcut: <the limit>, <when to upgrade>`.
- Plain English in the app and the docs: short sentences, sentence case, no jargon. The app's words are in ui.md, section 8.
