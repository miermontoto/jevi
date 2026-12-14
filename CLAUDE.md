# CLAUDE.md

jevi: public gym + macro companion for Hevy (not affiliated with Hevy). `docs/plan.md` holds the binding decisions and milestones; read the relevant section before changing scope, data handling or legal copy.

## Architecture

Single process: Hono on :3000 serves `/api/*` and the SvelteKit SPA (adapter-static, `200.html` fallback) → SQLite (`data/jevi.db`, WAL). Shared code comes from the `platform/` git submodule (`@platform/*`, TS source, bundled by tsup).

- `packages/api` — Hono API. Layers `db ← queries ← services ← routes/mcp/jobs/cli`: a layer never imports one above it (`layer-imports.test.ts` ratchet, baselines only shrink). `src/testing/` holds test-only helpers (fake Hevy, fake OFF, fake runner host, an HTTP test daemon for the real host, test env).
- `packages/web` — SvelteKit 5 SPA, paraglide i18n (en base, es), PWA (generated sw, `200.html` precached).
- `packages/contracts` — enums, types and pure helpers shared by api and web.
- `packages/metrics` — pure engine: no IO, clock, randomness or `@platform` (`purity.test.ts`).
- `packages/foods` — builds the read-only `foods.sqlite` (CIQUAL 2025 + USDA Foundation/SR Legacy, per 100 g, FTS5) from `sources.json` (URLs, versions, licences, sha256 pins) plus the reviewed `aliases.csv`/`portions.csv`. The api imports only `@jevi/foods/schema` (search SQL, `toFtsQuery`).

## Commands

Node 22 via fnm, pnpm 11 via corepack (`packageManager`): prefix with `fnm exec --using=22 --` outside an fnm shell.

```bash
pnpm dev                          # api (tsx watch) + vite dev (proxies /api to PORT)
pnpm check                        # oxlint + tsc (api, contracts, metrics) + paraglide compile + svelte-check
pnpm test                         # node:test via `tsx --test` in every package (no vitest)
pnpm build                        # web → packages/api/static → api (dist + migrations)
pnpm db:generate --name=<change>  # drizzle migration from db/schema.ts; review the SQL before committing
pnpm foods:build [--out <path>] [--cache <dir>]  # foods.sqlite (default packages/api/data/); downloads ~80 MB into packages/foods/.cache once
pnpm version:bump                 # VERSION in packages/api/src/constants.ts (the pre-commit hook does it)
pnpm --filter @jevi/api hevy:types  # regenerate services/hevy/openapi.d.ts + openapi.meta.json from Hevy's published spec
docker compose exec jevi node dist/purge-hevy.js --all  # operator: delete every Hevy-derived row of every user (ledgered)
```

## Rules

- **Owner scope**: every query on a table with `user_id` (and `users` by `id`) takes `userId` first and filters `eq(<table>.userId, userId)`. `owner-scope.test.ts` enforces it; `OWNER_BASELINE` only shrinks.
- **Lazy config**: env is read only through the getters in `api/src/config.ts`, never at import. Missing optional config disables its feature, never the boot.
- **Auth**: mier id OIDC (`routes/oidc.ts`), `__Host-` cookies (Secure, Path=/, no Domain). Pre-auth and machine paths live in `constants.ts`. State-changing `/api` requests need `Sec-Fetch-Site: same-origin` except machine paths (webhook, runner). Two session cookies → 400. Readonly sessions read but never write.
- **Redirects**: any client-supplied return target (`returnTo`, `next`) goes through `safeOwnPath` from `@jevi/contracts` (API: public origin; web: `location.origin`), never a regex.
- **i18n**: no user-facing string outside `packages/web/messages/{en,es}.json` and `messages/legal/`; both locales keep the same keys; Spanish with full diacritics. Legal pages are DRAFTS until reviewed (`DraftNotice`).
- **Hevy provenance**: every row from Hevy lives in a table with `hevy_derived` (connection, workouts, routines, templates, stale weeks, `weight_entry` rows with source `hevy`); `purgeHevyData` must delete all of them, and a new Hevy table goes there too (`routes/hevy.test.ts` checks every `hevy_derived` column). Hevy writes go through queries that re-check the link (`hevy_user_id`) inside their transaction, so a sync in flight can't resurrect a disconnected account.
- **Hevy calls**: only through `services/hevy/client.ts` (global 800/5-min budget; only a background 429 from api.hevyapp.com pauses it; runtime zod on every shape: the spec marks all fields optional). Never trust `page_count`: listings go through `walk` in `sync.ts` (per-list and per-run page caps, an empty page ends it). Tests never touch the network: `testing/fake-hevy.ts` replaces `fetch` and throws on any other host.
- **Foods DB**: `FOODS_DB_PATH` (default `./data/foods.sqlite`; image: `/app/foods/foods.sqlite`, outside the data volume) opened as its own `readonly` connection (`db/foods.ts`), not ATTACHed: better-sqlite3 is built without URI filenames, so `?mode=ro` can't be used. Missing or wrong schema → search without CIQUAL/USDA, never a failed boot. Bump `FOODS_SCHEMA_VERSION` when its DDL changes. Changing a source = new URL/version/sha256 in `sources.json`; a dangling ref in the CSVs fails the build.
- **Open Food Facts**: only `services/off.ts` calls it (v2 product by GTIN, UA `jevi/<VERSION> (<PUBLIC_BASE_URL>)`, never personal data; global 12/min budget, 6/min per user; fetch in `ROOT_CONTEXT` so the EAN stays out of spans). `off_product` caches found/not_found (30/7 days) with no user or scan data; busy/down → `off_pending`, drained by `jobs/off.ts`. Text search only offers OFF products the user already logged; an `off:<ean>` ref resolves only for a user with an `off_seen` row (written when a barcode lookup returns OFF data) or a logged line, else it's a 404 like an unknown EAN. An EAN new to the user costs their limit and a global slot even on a cache hit, and stale cache is only served to users who saw it: cost and answer never reveal other users' scans (only timing does, accepted). Food identifiers go in query strings, never paths (the access log records paths). Tests use `testing/fake-off.ts`.
- **User tables for J7a**: there's no export yet and account deletion relies on `ON DELETE CASCADE`; J7a's export must cover every `user_id` table (including `off_seen`, `meal_item`, `day_log`, `user_food`, `meal_estimate`, `meal_photo` with its blobs, `agent_food_ref`, `agent_reply`, `runner_notice`, `rh_*`), J7a must put the export button ("Descarga tus datos antes") in the consent withdraw dialog (`ConsentCard.svelte`), account deletion must call `revokeAgentAccess` (unpairs machines, cancels runs) before the cascade, and a backup restore must re-apply `deletion_ledger` (scopes `hevy`, `health`, `ai`). Every user table (nested table objects included) is deleted by a purge, cascades from a purged table, or is listed in `PURGE_EXEMPT` (`routes/health-consent.test.ts`).
- **Weights**: one row per (user, day, source); the effective one follows `WEIGHT_PRECEDENCE` (manual > device > hevy). Manual rows have `hevy_derived = 0`, so a Hevy disconnect keeps them.
- **Health consent**: connecting, polling, syncing and the webhook all require an active `health_data` consent of the current `CONSENT_VERSION` (bumping it pauses sync until users re-consent). Every food, meal and weight route is behind `requireHealthConsent` (`routes/guards.ts`, 403 `{ error: 'consent' }`); `meals` is mounted at `/api`, so gate it per prefix, never with `use('*')` (that would also catch the account routes). Withdrawing purges Hevy data and then everything logged (`queries/health.ts`) in one transaction (`services/consents.ts`), with a `health.purge` audit row holding counts only. A new health table must join that purge.
- **Agents (J5)**: the server never calls an AI provider; runs execute on the user's machine via duckhunt-runner (pinned: `RUNNER_VERSION`, never `@latest`). The real host is wired in `services/agent/runner.ts` (oauth-as with redirect policy `runner`, `/authorize` only for the runner resource; `createRunnerHost` on `rh_*`) and mounted by `routes/runner.ts` (`/oauth/*`, `/api/runner/v0/*`, `/.well-known/agent-runner`, `/mcp`). Consent/OOB screens are SPA pages (`RUNNER_PAGES` in contracts). `AGENT_FAKE_HOST=1` swaps in the in-memory fake host and throws at startup unless `NODE_ENV` is `development`/`test`. Consents are re-checked at claim (`choose` returns null), per attachment download, per tool call (`allowAgentTool`, also past `timeoutMs` + grace: the kit doesn't end segments) and at boot (`cancelUnconsentedRuns`). Every run is profile `read` with no shell/web/memory; tool inputs are `zod/v4`; only `ToolUserError` messages reach the agent. `onResult` must never rely on `RunSpec.host`. Cancel live runs BEFORE a purge deletes `rh_run` (revokes the per-run tokens); a tool that returns Hevy data must call `markRunHevyDerived`. Photos: `prepareImage` + content-addressed blobs under `MEDIA_DIR`; row before blob, `mealPhotos().purge/sweep` delete orphans. `runner-conformance.test.ts` runs the kit's conformance (the `ask_user` case is a known gap); set `JEVI_CONFORMANCE_DAEMON_DIR` to a `duckhunt-runner` install to include the real daemon.
- **Weekly runs (deferred, needs J4)**: under `HEVY_AI_APPROVAL=on_demand` the Monday run must not be scheduled (button only, plan §9).
- **Hevy AI gate** (Hevy's terms, legal): `HEVY_AI_APPROVAL` = `none` (default; unknown → none) | `on_demand` | `standing`. Under `none`, Hevy-scoped tools and Hevy-derived fields (e.g. weights through `listEffectiveWeights({ hevy: false })`) reach only accounts whose mier id sub is in `HEVY_AI_OWNER_SUBS`. A new tool returning Hevy data needs scope `hevy` or an explicit field filter, and a case in `mcp/hevy-gate.test.ts`.
- OAuth connect state is in-memory and single-use (`services/hevy/connect.ts`): a restart only drops pending connects. Per-user limits use `src/rate-limit.ts` (platform's limiter isn't exported).
- **Body limit**: `createPlatformApp` caps every `/api/*` body at 1 MiB (413) before the session gate. A route that needs more, or a pre-auth one with a tighter cap (the Hevy webhook), goes in `bodyLimit.exempt` and sets its own `bodyLimit` on the route, after auth: never raise the global one.
- **Metrics (J4)**: `@jevi/metrics` builds `week_bundle/1`, `workout_bundle/1` and `day_bundle/1` from a `History` whose inputs carry `hevy_derived`. Every datum is a `Field { id, hevy_derived, value }` at the top level of `fields` (never nested: `nutritionOnly` and the shape test rely on it); a trend, TDEE or target built from any Hevy weight stays Hevy-derived. `nutritionOnly` strips them and fails closed (`bundles/nutrition-only.test.ts`). Any change of formula, constant or rounding bumps `METRICS_VERSION` and regenerates the goldens (`JEVI_UPDATE_GOLDENS=1 pnpm --filter @jevi/metrics test`, review the diff). Fixtures come only from `syntheticHistory` (`no-hevy-ids.test.ts` rejects UUIDs, Hevy template ids and Hevy links). `/api/metrics/{week,day,workout,profile}` recompute per request (no tables yet; the goal comes in the query, the web keeps it in localStorage) behind `requireHealthConsent`; `loadHistory(…, { hevy: false })` (`services/metrics.ts`) leaves every Hevy row out. The body profile (`users.bmr_sex`, `birth_year`, `height_cm`) is health data: `purgeHealthData` nulls it (count `bodyProfile`); a new health column needs the same.
- New workspace package → add its `COPY .../package.json` line to the Dockerfile.
- Commit the lockfile together with any change to the `platform` submodule pointer; only pin platform commits already on its `origin/main`.

## Gotchas

- `svelte.config.js` keeps its build stamp in `process.env.JEVI_BUILD_STAMP`: kit ≥2.70 evaluates the config several times per build, and a fresh `Date.now()` per evaluation gives `200.html` and the chunks different `__sveltekit_*` globals (blank SPA).
- `@opentelemetry/api` is pinned `~1.9.1` (workspace override): the OTel SDK still declares a `<1.10` peer.
- The api must list as its own deps what bundled `@platform` packages import at runtime (otel, jose, fflate, dotenv, better-sqlite3).
- The inlang message-format plugin loads from jsdelivr: `paraglide-js compile` and the web build need network.
- Prod runs on this host (container on 127.0.0.1/172.17.0.1:3008). With it up, dev needs another `PORT` in `.env.local`. Smoke-test a build from a copy under the scratchpad (no `.env`, free port) and stop it by exact PID; never `pkill`/broad `pgrep`.
- `data/` holds health data: excluded from git, Docker context and Syncthing (`/jevi/data`, `/jevi/packages/api/data` and `/jevi/packages/foods/.cache` in `~/dev/.stignore`). Secrets live in `/home/mier/secrets/jevi.env`, backups in `/home/mier/backups/jevi`.
- **Backups**:
  - `jobs/backup.ts` runs hourly and takes a backup when the newest file is more than a day old. It makes an SQLite online backup to the container's tmp, age-encrypts it to `BACKUP_AGE_RECIPIENT` (Juan's public key only), and writes `jevi-<utc>.db.age` 0600, owned by the host dir's owner.
  - It keeps 14 daily copies plus the newest of each of the last 8 ISO weeks. Without the recipient, the job is off.
  - Restore on Juan's machine: `age -d -i <identity> jevi-<utc>.db.age > jevi.db`, then stop the container and replace `jevi.db` in the `jevi-data` volume, removing `-wal`/`-shm`. Hevy deletions since the backup are not replayed yet (J7a).
- Hevy env: `HEVY_CLIENT_ID`, `HEVY_CLIENT_SECRET` (also the webhook HMAC key), `SECRET_BOX_KEYS` + `SECRET_BOX_CURRENT_KID` (sealed tokens), `PUBLIC_BASE_URL` (callback `…/api/hevy/oauth/callback`, or `HEVY_REDIRECT_URI`). Missing any → Hevy is off (status `available: false`, webhook 404). Hevy has no token revocation endpoint: disconnect deletes the sealed tokens. `HEVY_WORKOUT_URL` (Open in Hevy) is unverified.
- fdc.nal.usda.gov's load balancer sometimes serves a stale, incomplete zip at the same URL: `sources.ts` retries a sha256 mismatch before failing. The Docker build keeps downloads in the BuildKit cache `jevi-foods-sources`.
- `hevy:types` sanitizes the spec before openapi-typescript (one schema has `required: true`); the weekly drift job only logs.
- `scripts/deploy-on-stop.sh` is not registered as a hook; it refuses to build with a dirty, unpinned or unpublished platform submodule.

## Conventions

Spanish lowercase Conventional Commits. Code comments minimal, Spanish, lowercase. Constants over magic strings.
