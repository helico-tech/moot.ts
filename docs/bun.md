# moot on Bun

The design pages were written for [moot in Rust](https://github.com/helico-tech/moot). What they say about the product is true here
word for word: operations, events, tables, addresses, limits, wording. What they say about how it is made is not. This page says what
stands in place of what, and why.

## In place of

| There | Here | Why |
|---|---|---|
| the crate `moot-api`, `serde`, `schemars` | `src/api`: `ops.ts`, `types.ts`, `schema.ts` | TypeScript has no types at run time. A small set of functions (`str`, `id`, `object`, …) gives the type, the check and the JSON Schema from one definition |
| `schema.gen.ts` from `openapi-typescript` | `import type` from `src/api` | the web app is in the same language: there is nothing to generate |
| `axum`, `tokio` | `Bun.serve` | HTTP and WebSockets are in the runtime |
| `rusqlite`, one writer and a few readers, `spawn_blocking` | `bun:sqlite`, one connection | JavaScript runs one thing at a time, so a transaction is never interrupted and needs no lock. The price is under [What it costs](#what-it-costs) |
| `argon2`, `sha2`, `hmac`, `getrandom` | `Bun.password`, `Bun.CryptoHasher`, Web Crypto | in the runtime. A password is hashed on another thread |
| `web-push-native` | `src/server/push.ts` with Web Crypto | the whole of RFC 8291 and VAPID is a few calls |
| `rmcp` | `src/server/mcp.ts` | moot has tools only, without sessions: a few JSON-RPC methods |
| `reqwest`, `tokio-tungstenite` | `fetch`, `WebSocket` | in the runtime |
| `clap` | `src/cli/args.ts` | a parser for exactly the fields that a schema can have. Its errors say the same as clap's |
| `rpassword` | `setRawMode` of the terminal | |
| Vite, `npm run build` | `scripts/web.ts`: `Bun.build` with a plugin for Tailwind | one tool less, and the build takes about a second |
| `build.rs` that embeds `ui/dist` | `scripts/build.ts` | the files of the web app go into the program that is compiled |
| Vitest | `bun test`; `test/preload.ts` adds the two helpers that Bun's `vi` has not | |
| `cargo test`, `cargo clippy` | `bun test`, `tsc --noEmit` | |
| `just <recipe>` | `bun run <script>` | the names are the same: `dev`, `ci`, `e2e`, `shots`, `gen` |
| Node, for everything above | nothing | Playwright runs with `bunx` |

So there are no dependencies from npm in the server and the CLI. What `package.json` lists goes into the web app, or builds and tests it.

## The build

`bun run build` makes `dist/moot`, ahead of time, in two steps:

1. `scripts/web.ts` bundles the web app: hashed files, each route its own part, the fonts beside the style sheet.
2. `scripts/build.ts` compiles `src/main.ts` with those files inside, the way `bun build --compile --bytecode --format=esm --minify` does.

`--compile` puts Bun's runtime, the code and the web app in one file: the machine it runs on needs nothing else. `--bytecode` has the
JavaScript parsed at build time, so that `moot --version` does not first parse the server. It is not machine code: the engine still
compiles the hot parts while they run. `--minify` keeps the code small, and `import()` in `src/main.ts` keeps a command from loading the server.

| Flag | Makes |
|---|---|
| none | `dist/moot` |
| `--test` | `dist/moot-test`, which listens to `MOOT_TEST_NOW` and `MOOT_TEST_LIMITS`. A release never does |
| `--no-ui` | `dist/moot-no-ui`, with a page that says how to build the web app |
| `--out <file>` | the same, somewhere else |
| `--target bun-linux-x64` | for another machine: also `bun-linux-arm64` and `bun-darwin-arm64` |

## What it costs

- **A bigger file.** About 90 MB, nearly all of it Bun's runtime. The Rust one is a fraction of that. The runtime also takes more memory
  than a Rust server that does nothing.
- **One thread for the database.** A slow query holds up everyone. All of moot's are bound by an index and a limit, and a team is small.
  `shortcut: one thread, move the reads to a worker when a search takes more than 50 ms.`
- **An x64 processor with AVX2**, so from about 2013 on. For an older one: `bun scripts/build.ts --target bun-linux-x64-baseline`.
- **No compiler that checks the borders.** Rust refuses SQL outside `store`, because only that module can name `rusqlite`. Here it is a
  rule in [AGENTS.md](../AGENTS.md).

## What it gives

- The table is the types. A field that changes in `ops.ts` turns the handler, the web app and the tests red in the editor, at once.
- One language, one tool and one lock file. `bun install` and `bun run ci` are the whole setup.
- A build of a few seconds, from nothing.

## Moving between the two

The tables follow the same page of the contract, but each program has its own migrations. Nobody has tried to open the data folder of one
with the other yet, so do not count on it. Stop the one before you start the other: on Linux neither sees the other's lock.
