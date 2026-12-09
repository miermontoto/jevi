# CLAUDE.md

jevi: public gym + macro companion for Hevy (not affiliated with Hevy). `docs/plan.md` holds the binding decisions and milestones; read the relevant section before changing scope, data handling or legal copy.

## Architecture

Single process: Hono on :3000 serves `/api/*` and the SvelteKit SPA (adapter-static, `200.html` fallback) → SQLite (`data/jevi.db`, WAL). Shared code comes from the `platform/` git submodule (`@platform/*`, TS source, bundled by tsup).

- `packages/api` — Hono API. Layers `db ← queries ← services ← routes`: a layer never imports one above it (`layer-imports.test.ts` ratchet, baselines only shrink).
- `packages/web` — SvelteKit 5 SPA, paraglide i18n (en base, es), PWA (generated sw, `200.html` precached).
- `packages/contracts` — enums, types and pure helpers shared by api and web.
- `packages/metrics` — pure engine: no IO, clock, randomness or `@platform` (`purity.test.ts`).

## Commands

Node 22 via fnm, pnpm 11 via corepack (`packageManager`): prefix with `fnm exec --using=22 --` outside an fnm shell.

```bash
pnpm dev                          # api (tsx watch) + vite dev (proxies /api to PORT)
pnpm check                        # oxlint + tsc (api, contracts, metrics) + paraglide compile + svelte-check
pnpm test                         # node:test via `tsx --test` in every package (no vitest)
pnpm build                        # web → packages/api/static → api (dist + migrations)
pnpm db:generate --name=<change>  # drizzle migration from db/schema.ts; review the SQL before committing
pnpm version:bump                 # VERSION in packages/api/src/constants.ts (the pre-commit hook does it)
```

## Rules

- **Owner scope**: every query on a table with `user_id` (and `users` by `id`) takes `userId` first and filters `eq(<table>.userId, userId)`. `owner-scope.test.ts` enforces it; `OWNER_BASELINE` only shrinks.
- **Lazy config**: env is read only through the getters in `api/src/config.ts`, never at import. Missing optional config disables its feature, never the boot.
- **Auth**: mier id OIDC (`routes/oidc.ts`), `__Host-` cookies (Secure, Path=/, no Domain). Pre-auth and machine paths live in `constants.ts`. State-changing `/api` requests need `Sec-Fetch-Site: same-origin` except machine paths (webhook, runner). Two session cookies → 400. Readonly sessions read but never write.
- **Redirects**: any client-supplied return target (`returnTo`, `next`) goes through `safeOwnPath` from `@jevi/contracts` (API: public origin; web: `location.origin`), never a regex.
- **i18n**: no user-facing string outside `packages/web/messages/{en,es}.json` and `messages/legal/`; both locales keep the same keys; Spanish with full diacritics. Legal pages are DRAFTS until reviewed (`DraftNotice`).
- New workspace package → add its `COPY .../package.json` line to the Dockerfile.
- Commit the lockfile together with any change to the `platform` submodule pointer; only pin platform commits already on its `origin/main`.

## Gotchas

- `svelte.config.js` keeps its build stamp in `process.env.JEVI_BUILD_STAMP`: kit ≥2.70 evaluates the config several times per build, and a fresh `Date.now()` per evaluation gives `200.html` and the chunks different `__sveltekit_*` globals (blank SPA).
- `@opentelemetry/api` is pinned `~1.9.1` (workspace override): the OTel SDK still declares a `<1.10` peer.
- The api must list as its own deps what bundled `@platform` packages import at runtime (otel, jose, fflate, dotenv, better-sqlite3).
- The inlang message-format plugin loads from jsdelivr: `paraglide-js compile` and the web build need network.
- Prod runs on this host (container on 127.0.0.1/172.17.0.1:3008). With it up, dev needs another `PORT` in `.env.local`. Smoke-test a build from a copy under the scratchpad (no `.env`, free port) and stop it by exact PID; never `pkill`/broad `pgrep`.
- `data/` holds health data: excluded from git, Docker context and Syncthing (`(?d)jevi/data`). Secrets live in `/home/mier/secrets/jevi.env`, backups in `/home/mier/backups/jevi`.
- `scripts/deploy-on-stop.sh` is not registered as a hook; it refuses to build with a dirty, unpinned or unpublished platform submodule.

## Conventions

Spanish lowercase Conventional Commits. Code comments minimal, Spanish, lowercase. Constants over magic strings.
