# jevi: final plan to a Hevy Labs MVP (2026-12-09 → submit 2027-01-13)

**Thesis.** One chain can sink the submission, and it runs through the platform:
1. Move the protocol modules into public `@platform/runner-protocol`.
2. Extend agent-runner/0 additively.
3. Build `@platform/runner-host` (M8-core).
4. Wire jevi's agent layer on top.

It fits on weekdays because P4 freezes its interfaces on Dec 15 and jevi builds against a fake host meanwhile. The 0.48.0 daemon needs a duckhunt credential, so a v0-only 0.49.0 ships Dec 17 and attachments and effort follow in 0.50.0 on Dec 22.

Three verified Hevy rules shape the rest:
1. **Labs needs no review.** "Your app works for 10 Hevy accounts straight away, no review needed. The judges will use it with their own accounts." A rejected app "can't be deleted" and "nobody can connect to it", and there is one app per account. So the review waits until after Jan 27, unless Hevy says in writing that Labs needs it.
2. **Name, logo and scopes are fixed at creation.** Only redirect URIs and the webhook can be edited. Routine write-back is one of Juan's decisions, so it becomes MUST and `modify-routine` is requested on purpose.
3. **AI features need Hevy's approval.** Until written approval arrives, agents see Hevy-derived data only on Juan's own account. Everyone else gets nutrition-only agent runs plus code-rendered training cards.

Deterministic features run in parallel lanes. The showcase uses a seeded synthetic history (labelled demo), so screenshots don't depend on holiday logging and use no Hevy slot. Before Labs, duckhunt prod gets only a DCR hotfix, a re-export shim and deploy guards; its kit migration follows after Labs, gated by golden fixtures.

**Facts checked (Dec 9):**
- **Hevy portal bundle:**
  - Entry is the intake typeform ("a live link or install the judges can use, a repo and three screenshots"); entries close Jan 16.
  - Review takes "5–7" days.
  - Create posts `{name, logo_url, redirect_uris, webhook_url, scope}`; only redirect URIs and the webhook can be edited.
  - "You need Hevy Pro to create an integration". "Request only the permissions your app needs".
  - AI: Hevy Data may be used "only to generate a response or recommendation the user requests".
  - The review description is 500 characters and shown to users.
- **Daemon:**
  - `config incompleta` without a legacy credential (config.ts:218), and the duckhunt-42 supervisor is always added (daemon.ts:486).
  - No i18n layer, and the strings are Spanish and duckhunt-specific.
  - `setup` restarts the unit and kills running runs, while `login --as` hot-reloads.
- **duckhunt prod:**
  - DCR accepts `javascript:` redirect URIs, and the consent page navigates to them (oauth-mcp.ts:84, authorize/+page.svelte:110).
  - The runner-protocol version is a fixture lock bumped 38 times since Nov 9 by duckhunt's test generators.
  - Every Stop deploys the main tree, submodule included, without tests.
- **Platform and consumers:** `~/dev/platform` lacks 2a3c947, which all consumers pin. sis and carreterinas install `platform/packages/*` with `--frozen-lockfile`.
- **Read runs:** they load user settings, and in `dontAsk` mode reads in working directories (incl. `additionalDirectories`) need no allow rule.
- **Media and hosting:**
  - duckhunt's stripper passes HEIC, HEIF and AVIF untouched.
  - 13 same-site `*.mier.info` vhosts include an anonymous upload drop.
  - Prod `.env` files are 0644 in Syncthing-synced `~/dev`.

## 1. Architecture overview

```mermaid
flowchart LR
  subgraph device["user device"]
    PWA["jevi PWA (SvelteKit SPA, es/en)<br/>Capacitor after Labs"]
  end
  subgraph own["user's machine (BYO runner)"]
    D["duckhunt-runner ≥0.50.0<br/>v0-only config"] --> CC["Claude Code<br/>(user's own auth)"]
  end
  subgraph fa["fa · nginx-proxy · jevi.mier.info (Cloudflare-proxied)"]
    API["jevi api :3008 (Hono)<br/>routes · /mcp · /hooks/hevy · jobs"] --> DB[("jevi.db WAL")]
    API --> REF[("foods.sqlite read-only")]
    API -. imports .-> PK["@platform runner-protocol · runner-host · oauth-as<br/>mcp-server · media · core-api · db · auth · oidc-rp · ui"]
  end
  PWA -- "__Host- session /api/*" --> API
  PWA -- "OIDC" --> MID["id.mier.info"]
  D -- "agent-runner/0 + attachment GET" --> API
  CC -- "MCP via daemon proxy (run token)" --> API
  API <-- "OAuth · REST · HMAC webhook · routine PUT" --> HEVY["Hevy API"]
  API -- "cache miss" --> OFF["Open Food Facts"]
```

Principles:
1. **Code computes, agents interpret.** Macros, e1RM, TDEE, targets and progression proposals are pure functions. Agents map words and photos to food-DB ids, explain and propose.
2. **Runner only.** The server never calls an AI provider. Agent output enters only as drafts or proposals through validated MCP tools, and the user confirms every change.
3. **Deterministic paths never need an agent.** A judge with no runner gets a complete app.
4. **Tenant isolation is the top invariant.** Every query takes `ownerId`, the MCP principal comes only from a run-bound token, a runner serves only the user who paired and confirmed it, and Juan's runner serves only Juan's accounts.
5. **Provenance.** Every Hevy-derived row or bundle field carries `hevy_derived`. That one flag drives the AI gate, the disconnect purge and export.
6. **Layers.** db ← queries ← services ← routes/mcp/jobs, enforced by duckhunt's `layer-imports.test.ts`.

## 2. Repos & packages

| repo | visibility | owns |
|---|---|---|
| ~/dev/platform | public | `@platform/runner-protocol` (modules + v0-ext/conformance fixtures, own version lock), `oauth-as`, `runner-host` (+`./testing`), `mcp-server`, `media`, `createSecretBox` in `auth`; `tests.yml` |
| ~/dev/duckhunt | private | `@duckhunt/runner-protocol` as a re-export **shim** that still owns the generated goldens (claim-kits, claims, toolset-v1*, v0, …) and their version lock; policy engine, prompts, duckhunt-42 serializer |
| ~/dev/duckhunt-runner | public npm | vendors modules from platform and goldens from duckhunt; 0.49.0, 0.50.0 |
| ~/dev/jevi | public | `@jevi/api`, `@jevi/web`, `@jevi/contracts`, `@jevi/metrics` (pure, with a seeded synthetic-history generator) |

**Licences.** Kit packages (runner-protocol, runner-host, oauth-as) are PolyForm-Noncommercial-1.0.0, each with its own LICENSE. mcp-server and media are CC-BY-NC-SA.

**Build and consumers.**
- Platform stays source-only TS, consumed via `workspace:*` and bundled by tsup with `noExternal: [/^@platform\//]`. Each package has a `tsx --test` script.
- Before their next submodule bump, sis and carreterinas add `!platform/packages/runner-*`, `!platform/packages/oauth-as` and `!platform/packages/mcp-server` to their workspaces, so frozen-lockfile builds never see kit dependencies.
- `runConformance` takes a `daemonDist` path instead of a devDependency on the runner.

Public APIs (frozen Dec 15):

```ts
// @platform/oauth-as: duckhunt's protocol surface + ~/dev/oauth's conditional-claim rotation
createOAuthAs<G>({ getDb, tables: defineOAuthTables(userIdRef), baseUrl(c), audiences, authorizeAudiences,
  registration: { perIpPerHour, redirects: 'runner' | 'https' }, consent: { user, page, grant } })
  → { router, wellKnown, tokens: TokenIssuer<G>, sweep }
// 'runner': own-origin oob URI + loopback http callback; 'https': https + loopback; other schemes → 400 everywhere
interface TokenIssuer<G> { validate(raw, audience); issueRunToken(subject, { runId, segment, audience, ttlMs }); revokeRun(runId); revokeClient(userId, clientId) }

// @platform/mcp-server (lift of duckhunt mcp/http.ts, define-tool.ts, raw-content.ts)
createMcpEndpoint<P>({ name, version, authenticate(c): P | null, allow(principal, scope): boolean, tools, bodyLimitBytes, rateLimit })
defineTool<P, I>({ name, input: ZodType<I>, access: 'read' | 'write', scope?: string, handler })  // allow() on list and every call

// @platform/runner-host
defineRunnerHostTables({ userId, extend? }); composeRunV0<H>(spec: RunSpec<H>, features): RunV0  // never serialises spec.host
createRunnerHost<K, X, H>({ getDb, tables, tokens, policy: HostPolicy<K, X, H>, prompts, events, notifier, hooks?,
  attachments?, minFeatures, maxMachinesPerUser, mcp }) → { router, discovery, runs, machines, sweep, tools, principal }
runConformance({ app | baseUrl, daemonDist, features }); createFakeHost(opts)   // ./testing

// @platform/media; @platform/auth
prepareImage(bytes, { allow: readonly Mime[], maxPx, maxBytes }) → { bytes, mime, w, h, sha256 }; createBlobStore({ root })
createSecretBox(keys: Record<kid, key>, currentKid) → { seal, open }   // AES-256-GCM, kid-prefixed
```

## 3. duckhunt M8 extraction design + regression safety

The decision stands: finish M8, move the kit to platform, migrate duckhunt onto it. This ordering keeps duckhunt prod and its churn off jevi's critical path.

**P1: split move without specifier churn (Dec 10–11; kill-switch Mon Dec 14):**
1. **Sync first.** Fast-forward `~/dev/platform` to origin/main. From then on, protocol changes happen only there, never inside a consumer's submodule.
2. **Modules go, fixtures stay.** The modules move verbatim into `@platform/runner-protocol` 0.38.4. duckhunt's package keeps its name as a re-export shim and keeps `./fixtures` with every generated set and its version lock. The 63 importers, the Dockerfile COPY line, worktree symlinks and open branches are untouched, and fixture churn stays a duckhunt-only commit. The specifier switch and the `runner-fixtures` rename happen in D3.
3. **Pin duckhunt's discovery.** It lists an explicit `DUCKHUNT_V0_FEATURES`, and `wire-v0.ts` maps announced names through an explicit inverse allowlist. A test asserts that a 0.50 announce yields the same legacy capability set as 0.48. A later bump past P2 therefore changes nothing in prod.
4. **Guard duckhunt's deploy hook.** `deploy-on-stop.sh` refuses to build when the platform submodule shows `+`/`-`, is dirty, or its HEAD is not an ancestor of `origin/main`. It also runs the golden subset (manifest, wire-v0, claim-kit) before `docker compose up --build`. jevi copies the hook.
5. **Two-source vendoring.** `vendor-protocol.mjs` reads `RUNNER_PROTOCOL_DIR` (platform) and `RUNNER_FIXTURES_DIR` (duckhunt), requires both commits to be on `origin/main` after a `git fetch`, and records both. Vendored bytes stay unchanged at 0.38.4.
6. **CI and worktrees.** Platform gets a minimal `tests.yml`; M8 work runs only in worktrees with an initialised submodule and a real `pnpm install`.

**S0: duckhunt DCR hotfix — done 2026-12-09** on branch `fix/oauth-redirect-schemes` (`c78c8def2`), pending merge + deploy. Prod check: all 83 registered redirect URIs were https or loopback http. Only https and loopback-http redirect URIs pass register, authorize and decision. The consent page refuses a non-http(s) `redirectTo`, and a test that registers `javascript:` expects 400.

Pre-Labs duckhunt work is S0 plus the P1 side. Live conformance against duckhunt (session cookie, synthetic prod entries) moves to D1.

**After Labs** (order is an open question; recommended D1 → C1 → D2 → D3 → D4):
- **D1 (test-only):**
  - `specOfLegacy(kit) → RunSpec<LegacyRest>`.
  - `composeRunV0(spec, BASE) === fixtures/v0/<case>` for the 109 cases, and `legacyOfSpec(spec) === fixtures/claim-kits/<case>` for the 113.
  - Conformance with duckhunt's feature profile against a scratch dist of a prod snapshot.
  - The drift rule written into AGENTS.md.
- **D2.** OAuth moves onto oauth-as (`'https'` policy, same replay policy): `grant_json` backfill, rename to `oauth_*`, drop `workspace_id`. The rehearsal also refreshes the real fa daemon credential and an MCP connector token, and replays a pre-migration access token. Deploy drained, with written `login` recovery steps.
- **D3.** rh_* rename and kit swap, closing t#495 M8.
- **D4.** duckhunt's daemon moves onto v0 per `beforeDuckhuntOnV0`.

**Neutral RunSpec:**

```ts
interface SegmentPolicy { profile; isolation; model?; effort?; toolset: ToolsetV1; timeoutMs; budgetUsd?; resources?;
  attachments?: V0Attachment[]; ext?: Record<`x-${string}`, unknown>; backend?: Record<string, unknown> }
interface HostPolicy<K, X, H> { machine(m): 'ok' | 'pending' | 'paused' | 'disabled' | 'upgrade_required';
  choose?(queue, m): number | null; segment(run, m): SegmentPolicy & { host?: H } }
type RunSpec<H = never> = SegmentPolicy & { ids; segment; prompt; fallbackPrompt?; session?; mcp; lease; events; host?: H }
```

`host` carries the legacy-only data (endTurn, live, permissions, readGit, maxTurns, autonomy, numeric id, seed, branch, aws, tool lists, the 4 kits with no v0 form), so both identities hold without a duckhunt field in the public type. `HostPolicy` replaces `PolicyComposer`, emptying TYPE_ONLY.

**Code movement.** Lifted: question form, secret mask, sweeper, claim atomicity, MCP modules, PKCE/audience helpers. Native: `composeRunV0`, v0 router, rh_* queries. Never moved: entries, workspaces, repos/aws/browser, autonomy, atlas, chat.

**rh_* shape.**
- Core columns use duckhunt's `agent_run` names and its **physical nullability**: `public_id`, `profile`, `segment` and `isolation` are nullable, and `kind` has no default. Invariants live in package queries.
- A P4 test compares `PRAGMA table_info` of a migrated duckhunt schema with the package's core specs.
- duckhunt-only columns come through `extend`. jevi adds `subject_kind`, `subject_id` and `hevy_derived`.

**D3 migration:**
1. A ratchet against literal table names in `sql\`` strings.
2. `ALTER TABLE agent_run RENAME TO rh_run` (likewise runner, agent_question and agent_run_segment/event/message). SQLite ≥ 3.26 rewrites child foreign keys, so there is no recreate cascade.
3. Index renames and `ADD requires_json`.
4. Check that the prod snapshot has no NULLs in the core columns, then rehearse with `foreign_key_check`, `integrity_check`, row counts and the full suite.

**Public-code audit** (hosts, emails, tokens, internal refs, gh secret scanning) before each lifted package's first push.

## 4. agent-runner/0 v0 extension

**Protocol 0.39.0** (additive; wire major stays "0"):

```ts
V0_FEATURE += { effort, attachments, toolsetFsRead: 'toolset.fs_read', backendInfo: 'backend_info' }
V0_OPTIONAL_ENDPOINT = { attachment: '/api/runner/v0/runs/{id}/attachments/{n}' }   // never in V0_ENDPOINT
V0_ATTACHMENTS_DIR_TOKEN = '<<agent-runner:attachments-dir>>'
interface V0Attachment { n: number; name: string; size: number; sha256: string; mimeType?: string }
interface RunV0 { …; effort?: RunEffort; …; attachments?: { files: V0Attachment[] }; backend?; ext? }
interface V0BackendInfo { auth_method?: string; api_provider?: string }   // announced only if discovery lists backend_info
```

Rules:
- **Announcement gates both directions.** The host sends `effort` or `attachments` only to a machine that announced them, and the daemon sends `backend_info` only to platforms that list it.
- **`n` is a per-run ordinal (1..20).** Files are at most 10 MiB, with checked names and sha256.
- **The attachment GET** answers 404 unless the run is running, held by this client_id, in its current segment, and owned by the token's user.
- **Fixtures.** `fixtures/v0-ext/` lives in platform's manifest; duckhunt's sets are untouched.

**R1a → duckhunt-runner 0.49.0 (Dec 10–17, no protocol change):**
- **Optional legacy credential.** It is optional whenever a v0 platform exists, and the duckhunt-42 supervisor starts only when one exists. The nullable `legacy` getter is handled across its 26 sites (status, logout, update relay, repo, aws).
- **v0 setup.** `setup <url> --as <id>` gets a v0 path that skips the repo and AWS steps.
- **Messages.** A zero-dependency message table, English by default and Spanish when `LC_ALL`/`LANG` starts with `es`, covers setup, login, status and logout. "duckhunt" becomes "your platform".
- **Tests:** a clean config with no legacy keys against a loopback v0 server, and legacy-cable regression with a credential present. On Dec 17, a setup smoke test as a fresh Linux user against the fake host.
- **Rollout.** fa upgrades through duckhunt's draining web update, never `setup`. Rollback: pin the unit to 0.48.0.

**R1b → 0.50.0 (Dec 16–22):**
- **Plumbing.** Vendor 0.39.0; `claimOfV0` maps effort and attachments (`id = n`); `V0Platform.attachment` reuses `syncAttachments`.
- **Scoped read under `fsRead:false`, only in segments with attachments:**
  - The run's cwd is its own attachments dir (`<platformHome>/attachments/<runId>/`). It is stable across segments, so `--resume` works, and it is the only implicit read scope.
  - Bare `Read` leaves the deny list; Grep and Glob stay denied.
  - The user settings' `Read` allows **and** every `permissions.additionalDirectories` entry are mirrored into `Read(//<dir>/**)` denies. If one can't be expressed, Read stays denied entirely.
- **Attachment lifetime.** On v0 platforms without the conversations extension, folders are deleted once the segment result is posted, and downloaded again next segment.
- **`backend_info`** comes from `claude auth status`.
- **Probe "scoped attachment read".** A settings file allows bare Read and sets `additionalDirectories`, and a file is planted in the old scratch cwd. Only the attachments dir may be readable.

**Gating in jevi:**
- Discovery lists `toolset_v1, model, effort, attachments, toolset.fs_read, backend_info`.
- `minFeatures = ['toolset_v1', 'model', 'toolset.fs_read']`. Only 0.50.0 or later announces `toolset.fs_read`, so this is the decision's "runner ≥ that release", checked by feature.
- Photo meals add `requires: ['attachments']`.
- Missing floor features → `upgrade_required` with `npx duckhunt-runner@latest setup https://jevi.mier.info --as jevi`.
- Every meal run also offers `get_meal_photo` (MCP image, JPEG, long edge ≤ 1568 px).

## 5. jevi data model (SQLite, drizzle, migrations at boot)

`jevi.db` lives in a docker volume, and `foods.sqlite` is ATTACHed read-only. Every user table has `user_id`, and a ratchet bans unscoped finders outside reference data.

- **Identity:**
  - `users(…, locale, timezone, units, bmr_sex, birth_year, height_cm, showcase)` and `auth_session(…, readonly)` (`__Host-jevi_session`)
  - `consents(user_id, kind terms|health_data|ai_processing, version, text_sha256, granted_at, withdrawn_at)`
  - `agent_settings`, `audit_log`
  - `deletion_ledger(subject, scope, at)`, re-applied after any restore
- **Platform:**
  - `oauth_*` (`grant_json='{}'`)
  - `rh_*`, plus `subject_kind`, `subject_id`, `hevy_derived`
  - `rh_runner`, plus `confirmed_at` (null means pending), `backend_info_json`, features and missing features, `last_claim_at`
- **Hevy:**
  - `hevy_connection(user_id pk, hevy_user_id UNIQUE, username, access_enc, refresh_enc, expires_at, scopes, status, events_watermark, last_sync_at)`. Re-linking an already-linked Hevy account needs explicit confirmation.
  - `hevy_template`, `muscle_override`, `hevy_workout(payload_json, updated_at, deleted_at, input_hash)`, `hevy_set` and `hevy_routine`.
- **Body:** `weight_entry(local_date, kg, fat_pct, source manual|hevy|healthkit|health_connect)`, unique on (user, date, source), with precedence manual > device > Hevy.
- **Food:**
  - `user_food`, `food_alias`, `portion_prior`, `recipe`/`recipe_item` (raw grams plus `cooked_weight_g`), `saved_meal`/`saved_meal_item`
  - `off_product(ean, json, fetched_at)`: a private cache, never exported
  - In foods.sqlite: `food`, `food_portion`, `food_fts` (FTS5, unaccent, es/en aliases)
- **Meals:**
  - `media(sha256, mime jpeg|png|webp, w, h, path, purge_at)`: stripped bytes only
  - `meal(public_id, eaten_at, local_date, slot, input, status draft|estimating|needs_answer|proposed|confirmed|discarded|expired, run_id)`
  - `meal_item(grams, grams_low, grams_high, basis, implicit, macro snapshot)`, `meal_correction`, `agent_food_ref(run_id, food_ref)`, `day_log(completeness)`
- **Targets and evaluations:** `goal`, `target(source code|proposal)`, `tdee_estimate(status warming|ok|paused)`, `metric_bundle(…, hevy_derived)`, `evaluation(…, model, provider, bundle_hash, hevy_derived)`, `recommendation`, `proposal(kind targets|routine, source code|agent, base_updated_at, status pending|applied|rejected|failed|superseded|expired, hevy_response_json)`.

## 6. Hevy integration

**OAuth app** (one per account; name, logo and scopes immutable):
- **Created 2026-12-09 as `jevi`** (Juan's choice), no logo. Callback `https://jevi.mier.info/api/hevy/oauth/callback` (dev: `http://localhost:5173/api/hevy/oauth/callback`), webhook `https://jevi.mier.info/api/hevy/webhook`. A development app can be deleted and recreated (only a rejected one can't), so a logo or companion name can still be added before review, at the cost of a new client id/secret.
- **Scopes:** `read-workout read-routine modify-routine read-exercise read-body-measurement read-profile`. Never `modify-workout` or `modify-body-measurement`. No Hevy logo.
- **Client and tokens.** Confidential client; state bound to the session id in a `__Host-` cookie. 1 h access tokens, and single-use refresh tokens rotated under a per-connection mutex and sealed with the secret box. `invalid_grant` → `broken` plus a reconnect banner.

**Client and budgets.** openapi-typescript types plus an envelope adapter; a global 800/5 min bucket (Hevy allows 1,000 per IP); routine PUTs ≤ 18/5 min.

**Sync:**
1. Backfill 12 weeks first, then the rest lazily, routines and body_measurements included. Juan's Hevy weights backfill on day one.
2. Events polling (`since=watermark−10min`): every 30 min for users active in the last 7 days, daily otherwise. Tombstones, last write wins, fail closed on unknown shapes, stale marking.
3. **Webhook.** `POST /api/hevy/webhook` (pre-auth, outside the session gate): timing-safe HMAC check, 200 within 5 s, dedupe and enqueue.

**Routine write-back (MUST):**
- **Proposal sources:**
  - **Code, for every user.** Double progression: when every working set hits the top of its rep range at RPE ≤ 8 for 2 exposures, propose +2.5 kg, or +1 rep where load can't change.
  - **Agents**, where the AI gate allows (§9).
- **Apply:** GET the routine, and mark the proposal `superseded` if `updated_at` moved. Otherwise PUT the full body with unknown fields kept verbatim, re-GET to verify, and store the response. Only weights, rep ranges and rest change, and jevi never POSTs a routine.
  - **GET → PUT mapping** (`services/hevy/routine-body.ts`, from Hevy's OpenAPI): the PUT body is `{ routine }` built from the GET minus the keys the PUT doesn't accept (routine `id`, `created_at`, `updated_at`; exercise `index`, `title`; set `index`), exercises and sets in `index` order. Everything else travels as read (`folder_id`, `superset_id`, `notes`, `rep_range` extras, unknown fields). The key lists are type-checked against `openapi.d.ts`. The weekly spec-drift job flags `routine_put` if they move and blocks writes until a check matches again.
  - **Safety:** off by default (`HEVY_ROUTINE_WRITE`). A change that would flatten sets (a repeated exercise, ramping weights, mixed or missing rep ranges) is never proposed or written, and agent changes have bounds (weight step at most max(5 kg, 10 %), rep range 1–50, rest 0–600 s). The verify step deep-compares the re-GET with the body sent (`drift`). One write per routine at a time.
  - **Undo:** the pre-PUT GET is stored as `hevy_before_json` (purged with the row). The operator command `restore-routine <proposalId> [--force]` puts it back by the same path, and refuses if the routine changed since jevi's write unless forced.

**Terms in the product.** No set-entry UI (an "Open in Hevy" link instead), the tagline "a companion for Hevy, not affiliated with Hevy", and a privacy policy that explains disconnection and deletion.

**Disconnect and termination (within 24 h).**
- Everything tagged `hevy_derived` is purged: `hevy_*`, Hevy weights, routine proposals with their before and after routines, Hevy-derived bundles, evaluations and recommendations, and Hevy-derived `rh_run` rows with their messages and events.
- Open runs are cancelled and their tokens revoked.
- The operator command `purge-hevy --all` handles app-level termination.
- Backups age out within 28 days, and restores re-apply the deletion ledger.

**Slots, questions, review:**
- **Slots.** Juan plus at most 3 friends leaves at least 6 for judges; the showcase uses none. Friends disconnect after the dry run if that frees slots.
- **Dec 10 email to developers@hevyapp.com** (Discord follow-up Dec 16):
  1. Do judges count against the 10 slots, and does a disconnect free one?
  2. Does a Labs entry need a review?
  3. May agent features use testers' Hevy Data before approval?
  4. Is "jevi" acceptable?

  The email also carries the full AI description, which the 500-character field can't hold.
- **Review (H1).** Submitted after Jan 27, with a description that matches behaviour exactly. If Hevy says Labs requires it, it goes in Dec 18–21 instead, with the repo as demo URL. The Labs entry itself is the intake typeform.

## 7. Nutrition data stack

- **CIQUAL 2025 (Licence Ouverte; verify the 2025 text) and USDA SR Legacy + Foundation (CC0)**, normalised to per-100 g with EU available carbs, into FTS5. es/en aliases are authored at dev time in Juan's own Claude Code session and committed as CSV; by Dec 18 only the foods Juan eats are reviewed.
- **OFF live.** Pinned `GET /api/v2/product/{ean}.json` on a cache miss only, with User-Agent `jevi/<VERSION> (contact)`, a global bucket of 12 per minute, a negative cache, and pending lookups when the bucket is empty.
- **ODbL.** A scan cache isn't a substantial part of OFF, so there is no export; display is a Produced Work, so "Contains data from Open Food Facts (ODbL)" appears on food detail and the licences page. Scan timestamps and negative entries are never exposed. An ODbL dump comes only with N1's OFF Spain subset from the official dump. No OFF images, no BEDCA, no paid APIs.
- **Precedence:** user foods and recipes > exact OFF match (Atwater-checked) > CIQUAL > USDA > agent estimate (flagged).
- **Atwater-EU check** on every row and agent item: a deviation above 15% warns, and any item above 3,000 kcal is rejected.
- **Text parser.** Quantity + unit + FTS turns clear segments into a draft. Unresolved segments become pick-a-food lines, or go to the agent when a runner is paired.

## 8. Deterministic metrics engine (`@jevi/metrics`, pure, versioned)

**Training:** set classes (warmup 0, failure = RPE 10, dropset 0.5, probable warmups flagged); load as `weight_kg` or BW ± weight; e1RM via RTS with RPE, else Epley capped at 12 reps; PRs with jumps over 15% held until confirmed; Theil–Sen trends; fractional sets per muscle per ISO week (primary 1, secondary 0.5) against seeded RP landmarks; the double-progression rule. Deload, adherence and data-quality blocks are SHOULD.

**Weight trend:** time-aware EWMA (α = 0.1) plus a 14-day slope.

**Adaptive TDEE (weekly Kalman):** observation = complete-day mean intake − ρ·slope (ρ = 7,700 kcal/kg); Q = 60², R widens with missing data; prior Mifflin–St Jeor × activity, clamped to 1,200–5,000; `warming` until 14 days, paused when more than 3 of 7 days are unlogged; unlogged days never count as zero.

**Targets:** cut ≤ 1% BW/week, bulk ≤ 0.5%, step cap ±150 kcal; floor = max(BMR × 1.1, a sex-specific constant); protein 1.6–2.2 g/kg, fat ≥ 0.6 g/kg and ≥ 20% of kcal, carbs the remainder.

**Bundles.** `week_bundle/1`, `workout_bundle/1` and `day_bundle/1`, with stable item ids and code anchor scores. Every field carries `hevy_derived`, and a TDEE or trend built from any Hevy weight counts as Hevy-derived. `nutritionOnly(bundle)` strips those fields.

**Golden tests use synthetic history only.** A seeded generator covers every metric branch and seeds the showcase. A CI ratchet fails on Hevy UUID or workout-id patterns in fixtures. An optional real-history check is local-only, from an age-encrypted snapshot in `/home/mier/backups/jevi`, skipped when absent.

## 9. Agent flows

**MCP server `/mcp`** on `createMcpEndpoint`:
- **Auth.** Only run-bound tokens are accepted (audience `<base>/mcp`, from `issueRunToken`, 24 h, revoked at result), and `run_id` null is rejected. jevi's `/authorize` accepts only `resource=<base>/api/runner`.
- **Limits.** REST-grade rate and size caps.
- **Tools.** Read: `get_context`, `get_meal_input`, `get_meal_context`, `get_meal_photo`, `food_search`, `food_get`, `barcode_lookup`, `get_day_log`, `get_metrics_bundle`, plus the hevy-scoped `get_exercise_history`, `get_routine` and `get_prior_evaluations`. Write: `propose_meal`, `submit_evaluation`, `propose_targets`, `propose_routine_change` (hevy), `reply`, `ask_user`.
- **Untrusted text** arrives as capped, control-stripped JSON fields.

**Hevy AI gate.** `HEVY_AI_APPROVAL = 'none' | 'on_demand' | 'standing'`, default `none`.
- **Under `none`:** hevy-scoped tools and fields only for owner accounts (Juan's own data on his own runner). Everyone else gets nutrition-only runs and code-rendered training cards. The synthetic showcase isn't Hevy Data.
- **Enforcement.** `platformTools` are computed at claim from a consent and connection snapshot. `allow()` re-checks consent, `hevy_connection.status` and the gate on every list and call.
- **Revocation.** Withdrawing consent, disconnecting Hevy, unpairing or deleting the account cancels the user's open runs and revokes their tokens.
- **On approval,** its conditions map onto the constant (`on_demand` disables the Monday run), and the approval is recorded in Art. 30.

**Every run:** profile `read`, toolset `{v:1, shell:'none', fsWrite:false, memory:false, web:false, vcsPush:false, fsRead:false, grants:[], platformTools}`.

| kind | trigger | model / effort | timeout · TTL | output |
|---|---|---|---|---|
| `ping` | wizard, after machine confirmation | haiku / low | 2 min · 1 h | `get_context`, `reply` |
| `meal` | photo/text/voice submit | sonnet / low | 5 min · 6 h | `propose_meal` |
| `weekly` | opt-in Monday 06:00 or button | opus / high | 20 min · 48 h | `weekly_eval/1`, `propose_targets`, gated `propose_routine_change`, ≤3 recommendations |
| `workout` (SHOULD) | opt-in, code-gated, ≤1/day | sonnet / medium | 10 min · 48 h | `workout_eval/1` |

**Meal pipeline:**
1. **Input.** The client re-encodes to JPEG (1568 px). `prepareImage` allows only JPEG, PNG and WebP; HEIC, HEIF and AVIF get an i18n "convert or retake". It strips metadata, guards dimensions and hashes, and only the stripped bytes are kept. The parser resolves the clear segments first.
2. **Draft and run.** jevi creates the draft and `rh_run(kind=meal)`, which requires attachments when there is a photo.
3. **Context.** `get_meal_context` returns time, slot, recent meals, aliases and priors.
4. **Items.** `{est, low, high}` grams with a basis. Only ids from `agent_food_ref` are accepted.
5. **Propose.** `propose_meal` validates with zod, computes macros in code, and returns warnings or `isError` so the agent can retry.
6. **Clarify.** At most one question; without `ask_user`, it rides on the card.
7. **Confirm.** The user confirms or edits. Corrections update priors and aliases, and an item set confirmed 3 times becomes a saved-meal suggestion.

**Evaluator lint** rejects unknown evidence ids, numbers more than 1% off the bundle, scores more than ±1 from their anchor without a `delta_reason`, and more than 3 recommendations or one without a success metric (3 attempts). `onResult` requeues once if the artifact is missing, then fails visibly.

**Scheduling.** `choose` orders meal > ping > workout > weekly, with daily quotas of 30 meals, 1 workout and 1 weekly per user. jevi never reads, schedules on or displays claude.ai plan `limits`; the runner's local runsPerDay ceiling throttles.

**Prompts and output.** Versioned, self-contained prompts (user settings load) in English, with output in `users.locale`. Prose renders as plain text, and every AI card shows "AI-generated · <model> via your runner (<provider>)" plus a report control.

## 10. BYO-runner onboarding & offline UX

**Wizard:**
1. **Requirements.** Mac or Linux (WSL), Node ≥ 22, Claude Code signed in. The guide covers both subscription and API-key logins.
2. **One command:** `npx duckhunt-runner@latest setup https://jevi.mier.info --as jevi`. The consent page says: "Approve only if you just ran the setup command yourself", and shows the client name, DCR age and redirect target. The OOB code page warns never to share the code.
3. **Confirm.** The machine appears as `pending` (label, first-seen IP and city, DCR age) until the user clicks "This is my computer". Each user can have at most 2 active machines, and every pairing raises an in-app notice with one-click revoke.
4. **Capability check.** The row shows version, features and backend (auth, provider). The backend is shown for transparency only; no auth mode is favoured.
5. **Ping, AI consent and per-evaluator opt-ins.**

**States:** no runner (locked AI buttons with "what you'd get"), online (last claim < 30 s), queued ("offline since HH:MM"; draft editable; on expiry "log manually" prefilled), running, needs_answer, pending, upgrade_required, paused.

Unpairing from either side revokes the credential and cancels the user's runs.

**Juan's runner.** The fa daemon serves only Juan's accounts. jevi and jevi-demo are added with `login https://jevi.mier.info --as <id>` (hot reload). Slots: jevi 1, duckhunt 3, `maxConcurrent` 4 (open question). jevi-demo stays paused except while it generates showcase outputs from synthetic data; judges never trigger it.

## 11. Clients

**Labs (PWA only).**
- An adapter-static SvelteKit 5 SPA served by `mountSpa`, with paraglide es+en from day one (full diacritics, no hardcoded strings).
- Tabs: Hoy/Today, Comida/Food, Entreno/Training, Revisiones/Reviews, Ajustes/Settings.
- **Input:** camera via file input plus a canvas JPEG re-encode. Barcode via `BarcodeDetector` with typed EAN entry, plus the `zxing-wasm` fallback in J3b. Voice via keyboard dictation.
- **Login** is mier id OIDC. Session, OIDC-state and Hevy-state cookies are all `__Host-`, and requests with duplicate session cookies are rejected.
- **Showcase.** `POST /api/demo/session` issues a short-TTL readonly session for the showcase user, with no IdP login. Readonly is a per-route capability deny (Hevy connect/callback, runner authorize/decision, consent, settings, export, upload, delete, every write). The showcase has no Hevy connection, and Juan prepares it through his own writable login.

**After Labs.**
- **C0** starts the Play closed-test clock as soon as a Capacitor shell builds.
- **C1** adds native tabs, the mobile OIDC handoff in `@platform/oidc-rp`, HealthKit and Health Connect weight behind `BodyWeightSource` with separate consents, ML Kit barcode, `@platform/push` with content-free payloads, an IndexedDB outbox, and the store-review kit (§12).

## 12. Compliance & security

**GDPR Art. 9.**
- Controller: Juan, in Spain. Versioned explicit consent, with a separate AI consent; minimum age 16.
- **Legal texts.** es/en privacy policy and terms are final by Dec 17, so Juan's own consent is recorded against them.
- **Full EIPD.** jevi meets four AEPD Art. 35.4 criteria: profiling, Art. 9 data, combined controllers' datasets and new technology. The EIPD uses AEPD's Gestiona method and covers photo error, eating-disorder harm, BYO-runner copies, the Hevy AI path, residual risk and Art. 36. It is done with the Art. 30 record before the first external account on Jan 12.
- **Export, delete, retention.** JSON export for Labs (CSV and photos zip later). Delete is a hard cascade that unpairs runners and revokes tokens. Photos are purged 30 days after confirmation and run events after 90. EU hosting; logs carry the userId only.
  - Deletion re-auth: `@platform/oidc-rp` `completeLogin` returns and enforces `auth_time`/`max_age`, mier id honours `max_age`, and jevi requires a mier id login within the last 10 minutes on the session to delete an account (the login's `auth_time`, or a `prompt=login` step-up from the delete screen).
  - Known limitation: DCR clients of machines unpaired before the J7a deploy have no link to their user (`runner_client` starts with that deploy), so account deletion can't find them. They keep only their self-declared machine name and need a one-off manual cleanup.
- **Wellness, not medical:** kcal floors, rate caps, and a gentle message after 3 or more complete days below the user's personal energy floor.

**AI and retention disclosure** (one text for Hevy, Apple 5.1.2(i) and AI Act Art. 50):
- **Provider.** jevi never calls one. The user's own Claude Code backend decides it (Anthropic, Bedrock, Vertex, Foundry or a proxy), shown per machine and card. Hevy Data reaches AI only as `HEVY_AI_APPROVAL` allows.
- **Provider retention:** 30 days with training off, up to 5 years with "Help improve Claude" on, and Commercial Terms with an API key.
- **Copies on the user's machine:** Claude Code's local plaintext transcripts (30 days by default), `/feedback` and survey sharing, and runner attachment folders (deleted when the segment ends).
- **Scope.** jevi's own deletion promises cover what jevi holds.

**Anthropic.** Decided 2026-12-09: no email and no gate. Any runner auth (subscription, API key, cloud provider) is allowed, treated as each user's own Claude Code use; the risk is accepted. jevi still shows no plan usage and never schedules on it.

**Backups and secrets.**
- Age-encrypted backups go to `/home/mier/backups/jevi` with 28 days of retention, and `(?d)jevi/data` goes into `.stignore`.
- **Prod env** lives at `/home/mier/secrets/jevi.env` (0600, outside `~/dev`, unsynced), referenced by an absolute `env_file` and listed in the fa daemon's per-machine secret deny.
- **Pre-existing:** the 0644 `.env` files of duckhunt, sis and carreterinas. A generic `Read(**/.env*)` deny lands with D1, since it changes toolset goldens. Secret-box ciphertexts are kid-prefixed for rotation.

**Ingress.** The existing Cloudflare-proxied record (same path as duckhunt.info) to fa, with a vhost cloned from duckhunt.info.conf (port 3008 on bridge and loopback, XFF overwritten, `/mcp` unbuffered, 12m body). Enforced CSP (`script-src 'self'` plus `kit.csp` hashes). `nohtml` on the 0x0 volume. A dedicated domain before any store launch.

**Security.**
- **Audiences.** Bound by path. DCR uses the `'runner'` policy, and `/authorize` accepts only the runner resource.
- **Origin checks.** State-changing fetch routes require `Sec-Fetch-Site: same-origin`. OAuth callbacks are cross-site navigations, so they rely on state bound to the `__Host-` session.
- **Tokens.** Opaque and hashed, with (client, user) replay revocation.
- **Conformance cases:** cross-user claim; `/mcp` with another run's or a null-run token; attachment GET from another machine; claim by an unconfirmed machine; `javascript:` DCR → 400; Hevy-scoped call under the gate and any call after withdrawal → `isError`.
- **Prompt injection.** Runs have no shell, web or memory, and read files only in their own attachments dir. Writes create only proposals.

**Trademark (medium).** "jevi" sounds like HEVY (reportedly registered by Hevy Studios S.L.). The name stays. Ask Hevy in writing, verify EUIPO and OEPM, use store titles like "jevi — companion for Hevy", file no competing mark, and keep a fallback store name.

**C1 store review:** a writable, nightly-reset `review` account owned by Juan on a separate API-key runner; review notes and a video; mier id sign-up so reviewers can test deletion; the Play Health apps and Health Connect READ_WEIGHT declarations; an Apple 5.1.1(ix) check.

**Licences.** Non-commercial, so jevi stays free; OFF, CIQUAL and USDA are attributed.

## 13. Milestones & critical path

**Lanes.** Parallel Claude Code sessions in `.claude/worktrees`, with Juan as sole integrator and one integration window per weekday. Every gate falls on a weekday. Dec 24 and Dec 28–Jan 5 are planned at 50%, with no work on Dec 25, Jan 1 or Jan 6.

**Critical chain.** P1 (Dec 10–11) → P2 (Dec 14–15) → P4 implementation (Dec 16–23) → J5 wiring and e2e (Dec 28–Jan 5) → J7b (Jan 7–13) → submit Wed Jan 13. J5's jevi side (tools, validation, prompts, wizard, consent) runs Dec 16–23 on the fake host. Float is about 3 weekdays: roughly 1 inside J5, plus Jan 14–15.

**Effort.** Platform ≈ 16.5 focused days, runner 6.5, duckhunt S0 0.5, jevi ≈ 40 (per-milestone figures in the structured list). That means 3–4 sessions Dec 10–23 and 2–3 over the holidays. Cut order if capacity runs short: J6b, then the zxing fallback (typed EAN stays), then the J4 SHOULD blocks, then the events feed.

**Kill-switches:**

| date | check | if red |
|---|---|---|
| Thu Dec 10 | Hevy Pro confirmed; emails sent | Send by Dec 11 |
| Mon Dec 14 | P1 merged with vendor hash unchanged | P2 proceeds in platform; duckhunt side by Fri Dec 18 at the latest |
| Tue Dec 15 | P4 interfaces + fake host frozen; Hevy app created | J2 continues on the API key; J5 starts on what is frozen |
| Thu Dec 17 | 0.49.0 on npm; legal texts final | v0-only can't be cut: Mon Dec 21 at the latest |
| Tue Dec 22 | 0.50.0 on npm | Probe red: download + `get_meal_photo` only. Attachments and effort can't be cut: Wed Dec 23 at the latest |
| Wed Dec 23 | P4 conformance green (real daemon + fake-claude, jevi profile) | Pin jevi's own submodule to platform `feat/runner-host` head (never duckhunt's); cut `ask_user` and the events feed |
| Tue Dec 29 | Meal pipeline e2e on Juan's runner | No J6b |
| Mon Jan 4 | Clean-machine pairing on macOS + Linux (new OS user, 0.50.0, no duckhunt credential); legal pages live | "Beta" label; if broken, hide pairing and submit the deterministic MVP plus a video |
| Fri Jan 8 | Feature freeze | Drop unfinished SHOULD items |
| Mon Jan 11 | EIPD + Art. 30; showcase seeded and generated; 3 screenshots | No friends' accounts before the EIPD |
| Tue Jan 12 | Dry run with ≤3 friends | Fixes only |
| Wed Jan 13 | Typeform submitted; prod frozen on the `labs` tag (Stop hook off) until Jan 27 | Jan 14–15 buffer |

**MVP cut.**
- **MUST:** PWA es/en, login, consent, legal pages, JSON export, delete; Hevy OAuth/sync/webhook, training dashboard, routine write-back with code proposals; search, barcode, manual entry, text parser, saved meals, recipes; weight, adaptive TDEE and targets; runner pairing with confirmation, ping and offline states; agent meal estimation (photo, text, voice); gated opt-in weekly review; AI labels.
- **SHOULD (cut at the Jan 8 freeze):** the post-workout evaluator, `ask_user`, the live feed, deload/adherence.
- **After Labs:** H1, D1, C0/C1, D2–D4, N1. C1 runs on a branch with a staging vhost, and jevi doesn't bump its platform submodule to D2 changes before Jan 27.

## 14. Risks (summary)

- **High:** the Hevy review/rejection and slot cap; no Hevy AI approval; Anthropic policy; judges without a runner; the v0-only blocker; M8-core slip on one integrator; the duckhunt DCR XSS until S0; Art. 9 and the EIPD.
- **Medium:** rogue-runner pairing; scoped-read semantics; cookie tossing; synced secrets; the trademark; duckhunt submodule regressions; publishing private code; purge completeness; prompt injection; photo error; consumer lockfiles; fa restarts; store review; the D3 rename.
- **Low:** settings drift; NC licences.

Mitigations are in the structured list.

## 15. Decision log (2026-12-09)

- Accepted plan defaults: Hevy & Labs (review only after Jan 27; Juan's own Hevy data may reach agent runs before Hevy AI approval; synthetic labelled showcase), fa daemon `maxConcurrent` 3 → 4, post-Labs order D1 → C0/C1 → D2 → D3 → D4 with an individual Apple account.
- Hevy OAuth app named plain `jevi` (not "jevi · companion for Hevy").
- Domain: `jevi.mier.info` is temporary; read it from `PUBLIC_BASE_URL` and switch before real users pair runners.
- Anthropic: no email, no gate; any runner auth allowed (risk accepted).
- duckhunt S0 merged as `d3b8a7377` and deployed the same day.

## Appendix A. Milestones

| id | name | repo | start | end | Labs MVP | depends on |
|---|---|---|---|---|---|---|
| M0 | External setup, registrations and early questions | multi | 2026-12-09 | 2026-12-15 | yes | — |
| S0 | duckhunt prod DCR redirect hotfix | duckhunt | 2026-12-10 | 2026-12-11 | no | — |
| P1 | runner-protocol split move to platform (M8-core step 1) | multi | 2026-12-10 | 2026-12-14 | yes | — |
| P2 | agent-runner/0 extension: protocol 0.39.0 | platform | 2026-12-14 | 2026-12-15 | yes | P1 |
| P3 | @platform/oauth-as + createSecretBox | platform | 2026-12-10 | 2026-12-17 | yes | — |
| P4 | @platform/runner-host + @platform/mcp-server + conformance (M8-core gate) | platform | 2026-12-14 | 2026-12-23 | yes | P1, P2, P3 |
| P5 | @platform/media lift | platform | 2026-12-16 | 2026-12-18 | yes | P1 |
| R1a | duckhunt-runner 0.49.0: v0-only daemon + en/es messages | duckhunt-runner | 2026-12-10 | 2026-12-17 | yes | — |
| R1b | duckhunt-runner 0.50.0: attachments, effort, scoped read, backend_info | duckhunt-runner | 2026-12-16 | 2026-12-22 | yes | P2, R1a |
| J1 | jevi scaffold, auth, consent ledger, legal texts, deploy | jevi | 2026-12-10 | 2026-12-17 | yes | M0 |
| J2 | Hevy OAuth connect + sync + webhook + provenance | jevi | 2026-12-14 | 2026-12-18 | yes | J1, M0 |
| J3 | Nutrition core (cut scope) + weight + dogfood start | jevi | 2026-12-14 | 2026-12-18 | yes | J1 |
| J3b | Text parser, saved meals, recipes, zxing fallback, full alias review | jevi | 2026-12-21 | 2026-12-30 | yes | J3 |
| J4 | @jevi/metrics: synthetic generator, training metrics, TDEE, targets, bundles | jevi | 2026-12-17 | 2026-12-30 | yes | J2, J3 |
| J5 | jevi agent layer: pairing, MCP, meal pipeline, gated weekly review | jevi | 2026-12-16 | 2027-01-05 | yes | P3, P4, P5, R1b, J3, J4 |
| J6a | Routine write-back (MUST) | jevi | 2026-12-30 | 2027-01-05 | yes | J2, J4, J5 |
| J6b | SHOULD tier: post-workout evaluator, ask_user, live feed | jevi | 2027-01-04 | 2027-01-08 | yes | J5 |
| J7a | Export, delete, EIPD and Art. 30 record | jevi | 2027-01-04 | 2027-01-11 | yes | J1, J2 |
| J7b | Labs hardening, showcase and submission | jevi | 2027-01-07 | 2027-01-13 | yes | J5, J6a, J7a |
| H1 | Hevy review application | jevi | 2027-01-28 | 2027-02-06 | no | J7b |
| D1 | duckhunt test-only RunSpec goldens + conformance | duckhunt | 2027-01-19 | 2027-01-22 | no | P1, P4 |
| C0 | Capacitor shell + store clocks | jevi | 2027-01-19 | 2027-01-22 | no | J7b |
| C1 | Native apps, HealthKit/Health Connect, push, store submission | jevi | 2027-01-25 | 2027-03-05 | no | C0, J7b |
| D2 | duckhunt OAuth onto @platform/oauth-as | duckhunt | 2027-03-08 | 2027-03-19 | no | P3, D1 |
| D3 | duckhunt rh_* rename + kit swap (M8 complete) | duckhunt | 2027-03-22 | 2027-04-16 | no | D1, D2 |
| D4 | duckhunt daemon onto the v0 cable | duckhunt | 2027-04-19 | 2027-05-07 | no | D3 |
| N1 | Nutrition and evaluator depth | jevi | 2027-04-19 | 2027-05-14 | no | C1, D3 |

Deliverables:

- **M0 External setup, registrations and early questions**
  - Confirm Juan's Hevy account has Hevy Pro (required to create an integration)
  - Email developers@hevyapp.com on Dec 10, with a Discord follow-up on Dec 16. Ask: do judges count against the 10 slots, and does a disconnect free one; does a Labs entry need a review; may agents use testers' Hevy Data before approval; is the name 'jevi' acceptable. Include the full AI-feature description
  - Create the Hevy OAuth app by Dec 15 with Juan's chosen immutable name and a logo without Hevy marks. Scopes: read-workout, read-routine, modify-routine, read-exercise, read-body-measurement, read-profile. Redirects for prod and localhost; webhook set once the vhost is live
  - Cloudflare-proxied record jevi.mier.info → fa.mier.info (Cloudflare terminates TLS and sees the traffic). nginx vhost cloned from duckhunt.info.conf (two-phase cert, port 3008 on the docker bridge and loopback, XFF overwrite, /mcp unbuffered, 12m body)
  - Register a mier id confidential client; create the public GitHub repo with the platform submodule pinned at origin/main
  - Create /home/mier/secrets/jevi.env (mode 0600, outside ~/dev, unsynced); set nohtml on the 0x0 copyparty volume
  - Write down the slot budget: Juan plus at most 3 friends, at least 6 for judges, none for the synthetic showcase
- **S0 duckhunt prod DCR redirect hotfix**
  - Accept only https or loopback-http redirect_uris at /register, /authorize and the consent decision
  - Consent page refuses to navigate to a non-http(s) redirectTo
  - Test: registering javascript:alert(1)// returns 400; merged to main and deployed
  - 0.5 focused days
- **P1 runner-protocol split move to platform (M8-core step 1)**
  - ~/dev/platform fast-forwarded to origin/main first (it lacks 2a3c947); from then on, protocol changes only in ~/dev/platform
  - @platform/runner-protocol 0.38.4: modules verbatim, PolyForm-NC LICENSE, its own manifest/versions.json for platform-owned fixture sets (v0-ext, conformance)
  - duckhunt keeps @duckhunt/runner-protocol as a shim. src/index.ts re-exports @platform/runner-protocol; ./fixtures and every generated golden set stay duckhunt-owned with their version lock. The 63 importers, Dockerfile COPY line and worktree symlinks are unchanged
  - duckhunt well-known lists an explicit DUCKHUNT_V0_FEATURES; wire-v0 maps announced names via an explicit inverse allowlist; test that a 0.50 announce yields the same legacy capability set as 0.48
  - duckhunt deploy-on-stop.sh refuses a dirty, unpinned or non-origin/main platform submodule and runs the golden subset before docker compose up --build
  - vendor-protocol.mjs gets two sources (RUNNER_PROTOCOL_DIR = platform, RUNNER_FIXTURES_DIR = duckhunt) and git fetch plus an ancestor-of-origin/main check for both; vendor.json records both, vendored bytes unchanged
  - Minimal platform tests.yml; negated workspace globs for the kit packages in sis and carreterinas before their next submodule bump
  - Work only in worktrees with an initialised submodule and a real pnpm install; public-code audit of the moved package
  - 2 focused days; kill-switch Mon Dec 14
- **P2 agent-runner/0 extension: protocol 0.39.0**
  - V0_FEATURE entries: effort, attachments, toolset.fs_read, backend_info, with matching V0_NAME_OF_CAPABILITY entries
  - V0_OPTIONAL_ENDPOINT.attachment (outside V0_ENDPOINT); V0_ATTACHMENTS_DIR_TOKEN; V0Attachment {n 1..20, name, size, sha256, mimeType?}; RunV0.effort and RunV0.attachments
  - V0BackendInfo {auth_method, api_provider}, announced only when discovery lists backend_info
  - fixtures/v0-ext (effort-only, attachments-photo, attachments-effort, fsread-false-attachments) in platform's manifest and versions.json; duckhunt's fixture sets untouched
  - Security hardening found in P1's review (pre-existing in duckhunt, moved verbatim, so deliberately not touched in P1):
    - `AGENT_AWS_READ_DENIED_COMMANDS` adds the read-shaped secret leaks: `lambda get-function` (its prefix also covers `get-function-configuration` and the env vars it returns), `ecs describe-task-definition`, `batch describe-job-definitions`, `codebuild batch-get-projects`, `elasticbeanstalk describe-configuration-settings`, `cloudformation get-template`; the daemon's mirrored list moves with it. Longer term, a per-service allowlist of operations instead of verb prefixes
    - approval-match prefix rules become default-deny: a `Bash(<prefix>:*)` rule is offered only for known test runners; launchers are detected by their subcommand (`uv run`, `poetry run`, `pnpm exec`, `cargo run`, `go run`) and interpreters by a versioned name (`python3.12`), falling back to the exact-command rule
  - 1.5 focused days
- **P3 @platform/oauth-as + createSecretBox**
  - defineOAuthTables with grant_json and run_id on access tokens
  - DCR with a per-IP limit and redirect policies: 'runner' (exact own-origin oob URI plus loopback http /callback) and 'https' (https plus loopback). Any other scheme is rejected at register, authorize and decision, and the consent helper never navigates to it
  - authorizeAudiences restricts /authorize (jevi: runner resource only); /mcp tokens are minted only via issueRunToken
  - Refresh-replay policy: revoke every refresh token of (client, user) and delete its non-run access tokens; conditional-claim rotation
  - RFC 8414/9728 handlers; TokenIssuer (validate, issueRunToken, revokeRun, revokeClient)
  - createSecretBox with kid-prefixed AES-256-GCM ciphertexts
  - Tests ported from mier id and duckhunt, including a javascript: redirect case → 400; public-code audit
  - 4 focused days; starts after the platform fast-forward
- **P4 @platform/runner-host + @platform/mcp-server + conformance (M8-core gate)**
  - Interface freeze Tue Dec 15: RunSpec<H> (host never serialised), SegmentPolicy, HostPolicy (machine incl. pending, choose, segment), PromptComposer, RunHooks, rh_* core column specs, createMcpEndpoint/defineTool (scope + allow hook), TokenIssuer; createFakeHost in ./testing
  - defineRunnerHostTables core columns matching duckhunt's physical nullability (public_id, profile, segment, isolation nullable; kind with no default); PRAGMA table_info test against a migrated duckhunt schema
  - composeRunV0 pure with frozen key order, reproducing duckhunt's 109 v0 fixtures from a pinned copy of claim-kits
  - v0 router: claim with minFeatures and per-run requires, pending/upgrade_required states, maxMachinesPerUser; lease, cancel, idempotent events and result, unpair; attachment GET checking owner, machine and segment; sweeper; questions-lite
  - @platform/mcp-server: stateless JSON, 405 on GET/DELETE, isError at 200, allow(principal, scope) on list and every call, rate and size limits, image content helper
  - runConformance({app|baseUrl, daemonDist, features}) with per-host feature profiles. Tenant-isolation cases: cross-user claim, foreign or null-run token on /mcp, foreign-machine attachment, unconfirmed machine claim, scoped call denied, call after withdrawal
  - Public-code audit before the first push
  - 7.5 focused days in 2 sessions; kill-switch Wed Dec 23
- **P5 @platform/media lift**
  - prepareImage(bytes, {allow, maxPx, maxBytes}): sniff, lossless metadata/GPS strip, dimension and bomb guard, sha256; HEIC/HEIF/AVIF rejected when not allowed
  - Test asserting that no JPEG APP1 Exif/XMP and no PNG eXIf/tEXt survives
  - createBlobStore({root}) content-addressed; public-code audit; duckhunt keeps its copy until D3
  - 1.5 focused days
- **R1a duckhunt-runner 0.49.0: v0-only daemon + en/es messages**
  - parseConfig accepts no legacy credential when at least one v0 platform exists; the duckhunt-42 supervisor runs only with a legacy credential; nullable legacy getter handled across its 26 sites (status, logout, update relay, repo, aws)
  - setup <url> --as <id> v0 path: discovery, DCR, consent, service install; repo and AWS steps skipped
  - Zero-dependency message table (English default, Spanish via LC_ALL/LANG) for setup, login, status and logout; duckhunt-specific wording removed
  - Tests: clean config with no legacy keys against a loopback v0 server; legacy-cable regression with a credential present (update relay, repo commands, status); setup smoke test as a fresh Linux user against the fake host
  - Release by tag on Dec 17; fa upgraded via duckhunt's draining web update, never setup; rollback = pin unit to 0.48.0
  - 3.5 focused days
- **R1b duckhunt-runner 0.50.0: attachments, effort, scoped read, backend_info**
  - Vendor protocol 0.39.0 (two-source vendor); claimOfV0 maps effort and attachments (id = n); parseDiscovery reads the optional attachment endpoint; V0Platform.attachment reuses syncAttachments; the v0 dir token is replaced
  - Scoped read in attachment segments under fsRead:false: cwd = per-run attachments dir; bare Read off the deny list, Grep and Glob still denied; user Read allows and every permissions.additionalDirectories entry mirrored into Read(//dir/**) denies; fail closed
  - Per-segment attachment folder deletion on v0 platforms without the conversations extension
  - backend_info {auth_method, api_provider} from `claude auth status`, sent only to platforms whose discovery lists backend_info
  - CLI probe 'scoped attachment read' with a permissive settings file, additionalDirectories and a file planted in the old scratch cwd; platform-v0 tests for download, sha mismatch and effort argv
  - Release on Dec 22; fa canary via draining update
  - 3 focused days
- **J1 jevi scaffold, auth, consent ledger, legal texts, deploy**
  - carreterinas skeleton + sis tooling + duckhunt infra: Dockerfile, compose with absolute env_file to /home/mier/secrets/jevi.env, lazy config.ts, layer-imports test, deploy hook with worktree skip and submodule guards
  - @jevi/api, @jevi/web, @jevi/contracts, @jevi/metrics; paraglide es/en; PWA manifest
  - mier id OIDC with __Host- session and OIDC-state cookies, duplicate-cookie rejection, Sec-Fetch-Site same-origin on state-changing fetch routes, enforced CSP via kit.csp hashes
  - users (showcase flag), auth_session.readonly, consents (terms, health_data, ai_processing), deletion_ledger, owner-scoped query ratchet
  - Final es/en privacy policy and terms by Dec 17, versioned in the consent ledger; age gate 16+
  - Live at https://jevi.mier.info; age-encrypted backups to /home/mier/backups/jevi; .stignore entry; no health values in logs or spans
  - 4 focused days
- **J2 Hevy OAuth connect + sync + webhook + provenance**
  - openapi-typescript client with envelope adapter, global 800/5 min bucket, window backoff, weekly spec ETag check; built on Juan's API key until the OAuth app exists
  - OAuth connect with state bound to session in a __Host- cookie, sealed rotating tokens, per-connection mutex, broken/revoked UX; UNIQUE(hevy_user_id) with explicit re-link confirmation
  - 12-weeks-first backfill incl. routines and body_measurements (Juan's weights on day one); jittered events polling, tombstones, stale marking
  - HMAC-verified /hooks/hevy answering 200 immediately, dedupe, queued sync
  - hevy_derived provenance on every derived row; disconnect purge over all tagged rows and Hevy-derived runs; purge-hevy --all operator command
  - 3.5 focused days
- **J3 Nutrition core (cut scope) + weight + dogfood start**
  - build-foods.ts: CIQUAL 2025 + USDA into a read-only ATTACHed foods.sqlite with FTS5 and unaccent; es/en aliases reviewed only for the foods Juan eats
  - OFF v2 barcode lookup with private off_product cache, UA, 12/min global bucket, negative cache, pending lookups; BarcodeDetector scanner plus typed EAN entry
  - Search with precedence, manual entry, user foods, day log with completeness, Atwater-EU warnings
  - Manual weight entry with precedence over Hevy weights
  - Juan dogfooding from Fri Dec 18
  - 4 focused days
- **J3b Text parser, saved meals, recipes, zxing fallback, full alias review**
  - Quantity + unit + FTS parser resolving clear segments into draft items; unresolved segments become pick-a-food lines
  - Saved meals; recipes with raw grams and cooked weight, scaled one-tap logging
  - zxing-wasm fallback for browsers without BarcodeDetector
  - Full es/en alias review for CIQUAL and USDA
  - 3 focused days
- **J4 @jevi/metrics: synthetic generator, training metrics, TDEE, targets, bundles**
  - Seeded deterministic synthetic-history generator (workouts, weights, intakes covering every metric branch; at least 8 weeks for the showcase)
  - Training metrics (set classes, e1RM RTS/Epley, PRs with jump hold, Theil-Sen trends, fractional sets and zones) plus the double-progression rule; deload/adherence/data-quality as SHOULD
  - EWMA weight trend, weekly Kalman TDEE with warming/pause rules and clamps, goal-rate targets with floors and step cap
  - week/workout/day bundles with stable ids, anchors, hashes and per-field hevy_derived; nutritionOnly()
  - Golden tests on synthetic data only; CI ratchet on Hevy id patterns in fixtures; optional local-only real-history check from an encrypted snapshot
  - Training tab and code-only weekly check-in screen
  - 5.5 focused days
- **J5 jevi agent layer: pairing, MCP, meal pipeline, gated weekly review**
  - Dec 16–23 against createFakeHost: MCP tools with scopes (hevy, nutrition, photo), propose_meal validation and grounding, prompts, pairing wizard UI, AI consent
  - Dec 28–30: wire oauth-as ('runner' redirect policy, runner-only authorize) and runner-host (discovery, consent page with DCR age and warning, rh tables, sweeper, HostPolicy per kind, minFeatures, per-run requires)
  - Machine confirmation step (pending until 'This is my computer'), max 2 machines, in-app pairing notice with one-click revoke; backend_info display and API-key banner
  - HEVY_AI_APPROVAL gate (default none: Hevy-scoped data only for owner accounts), claim-time platformTools snapshot, per-call allow(); cancel and revoke runs on consent withdrawal, Hevy disconnect, unpair or deletion
  - Photo upload through prepareImage (JPEG/PNG/WebP only), attachments plus get_meal_photo fallback; meal pipeline to proposal card to confirm with corrections and priors
  - Weekly evaluator after J4 bundles: opt-in standing request plus button, lint, propose_targets, gated propose_routine_change
  - RunHooks.onResult artifact check with one requeue; AI label with model and provider plus report control
  - Clean-machine pairing on macOS and Linux verified by Mon Jan 4
  - 8 focused days in 2 sessions
- **J6a Routine write-back (MUST)**
  - Code-made double-progression proposals for every user; agent proposals where the AI gate allows
  - Confirm, then GET + updated_at check (superseded), full PUT preserving unknown fields, re-GET verify, response stored; no routine POSTs; routine PUT budget
  - Proposals tagged hevy_derived and covered by the disconnect purge
  - 2 focused days
- **J6b SHOULD tier: post-workout evaluator, ask_user, live feed**
  - Lane opens only if the Dec 29 kill-switch is green
  - Opt-in, code-gated post-workout evaluator, at most 1 per day, owner-only under HEVY_AI_APPROVAL=none
  - ask_user form with segment+1 resume
  - Live events feed via 2 s polling
  - Cut at the Jan 8 freeze if unfinished; 3 focused days
- **J7a Export, delete, EIPD and Art. 30 record**
  - In-app JSON export; delete-account cascade including runner unpair, token revocation and the deletion ledger
  - Full Art. 35 EIPD with the AEPD method, with a residual-risk and Art. 36 decision; Art. 30 record; both private, done before friends' accounts on Jan 12
  - AI and retention disclosure: backend-dependent provider, provider retention tiers, local transcripts, /feedback paths, runner attachment folders; Hevy approval status
  - Licences page with OFF §4.3 notice, Licence Ouverte and USDA attribution; aviso legal; eating-disorder safeguards
  - 2.5 focused days
- **J7b Labs hardening, showcase and submission**
  - Tenant-isolation and security pass (query ratchet, audiences, /mcp limits, readonly route deny list)
  - Showcase user seeded with at least 8 weeks of synthetic history (labelled demo data) and AI outputs generated by the jevi-demo pairing; POST /api/demo/session readonly short-TTL sessions
  - 3 screenshots on Mon Jan 11 (TDEE band, training dashboard, meal proposal); demo video; public README with pairing guide recommending API-key mode
  - Dry run with at most 3 friends' Hevy accounts on Tue Jan 12, after the EIPD
  - Hevy Labs intake typeform submitted on Wed Jan 13; prod frozen on a labs tag with the Stop hook off until Jan 27
  - 3.5 focused days
- **H1 Hevy review application**
  - Submit after winners are announced (or Dec 18–21 only if Hevy states that Labs needs it); 500-character description matching behaviour exactly; terms and privacy URLs; demo URL
  - Full AI-feature description sent by email to developers@hevyapp.com
  - Map the approval conditions onto HEVY_AI_APPROVAL; record the approval reference in the Art. 30 record
- **D1 duckhunt test-only RunSpec goldens + conformance**
  - Test-only specOfLegacy(kit) → RunSpec<LegacyRest>; composeRunV0(spec, BASE) === fixtures/v0/<case> (109); legacyOfSpec(spec) === fixtures/claim-kits/<case> (113)
  - runConformance with duckhunt's feature profile against a scratch dist built from a prod snapshot (never live prod)
  - Generic Read(**/.env*) secret deny in the duckhunt server and runner, with regenerated toolset goldens
  - Drift rule in AGENTS.md: kit structure changes keep D1 green or port to the package in the same PR
- **C0 Capacitor shell + store clocks**
  - Minimal Capacitor build of the PWA via createCapacitorConfig info.mier.jevi
  - Check whether the Play account is personal and created after Nov 13, 2023; if so, start the closed test with at least 12 testers for 14 days
  - App Store Connect record created; jevi staging vhost for C1 work
- **C1 Native apps, HealthKit/Health Connect, push, store submission**
  - Native tabs, mobile OIDC handoff lifted into @platform/oidc-rp, ML Kit barcode, native camera, IndexedDB outbox
  - HealthKit and Health Connect weight behind BodyWeightSource with separate consents; @platform/push with content-free payloads
  - Store review kit: nightly-reset writable review account owned by Juan on a separate API-key runner, review notes and video, mier id sign-up for deletion testing
  - Play Health apps declaration plus Health Connect READ_WEIGHT; privacy labels; Apple 5.1.1(ix) check; store title 'jevi — companion for Hevy' plus a fallback name
  - Dedicated registrable domain; Hevy written OK on the name; store launch only after Hevy approval (H1)
- **D2 duckhunt OAuth onto @platform/oauth-as**
  - Migration: ADD grant_json with backfill, rename mcp_oauth_* to oauth_*, DROP workspace_id; 'https' redirect policy; same (client, user) replay policy
  - duckhunt ConsentPort (SPA consent, workspace choice, step-up); routes/oauth-mcp.ts removed
  - Rehearsal on a prod snapshot: integrity and FK checks, a real fa daemon credential refresh, an MCP connector refresh, a pre-migration access token on /mcp and /api/runner
  - Deploy with the daemon drained; login recovery steps documented
- **D3 duckhunt rh_* rename + kit swap (M8 complete)**
  - Raw-SQL table-name ratchet; raw references converted to drizzle interpolations
  - Prod snapshot verified to have no NULLs in core columns; hand-written ALTER TABLE ... RENAME TO rh_* migration, index renames, requires_json
  - Extension columns via extend; @duckhunt/runner-protocol specifiers switched and the fixtures package renamed runner-fixtures
  - Native RunSpec claim path; RATCHET and TYPE_ONLY emptied; duplicate kit modules deleted; golden matrix byte-identical; t#495 M8 closed
- **D4 duckhunt daemon onto the v0 cable**
  - beforeDuckhuntOnV0 checklist: conv-<id> switch, M5 aws decision, repo commands and conversation gc via x-duckhunt, shadow log watched
  - Legacy duckhunt-42 cable deprecated in the runner
- **N1 Nutrition and evaluator depth**
  - OFF Spain subset from the official dump via DuckDB with a published ODbL dump
  - Personal calibration from corrections; mesocycle evaluator; Forbes rho TDEE v2
  - CSV and photos-zip export; ws-hub realtime; @platform/api-client if a second consumer appears
  - Deletion re-auth once `@platform/oidc-rp` returns and enforces `auth_time`/`max_age` and mier id honours `max_age`: deleting an account requires a login within the last 10 minutes

## Appendix B. Risks

| severity | risk | mitigation |
|---|---|---|
| high | A Hevy review submitted during Labs could be rejected. A rejected app can't be deleted and nobody can connect to it, and there is one app per account, so every judge would be locked out with no recovery. | Labs runs on the 10 development slots, which need no review. The review (H1) goes in after Jan 27, or Dec 18–21 only if Hevy states in writing that Labs requires it. The description is written to match behaviour exactly, and the AI features are described by email. |
| high | The 10-slot cap may count judges, Juan and friends together, and it is unknown whether a disconnect frees a slot. | The synthetic showcase uses no Hevy account. The budget is Juan plus at most 3 friends, which leaves at least 6 for judges. Friends disconnect after the Jan 12 dry run, and the exact rules are asked in the Dec 10 email and on Discord. |
| high | Hevy terms require approval for AI features, and none will exist during Labs. Sending friends' or judges' Hevy Data to agent runs would breach the terms. | HEVY_AI_APPROVAL defaults to none: Hevy-scoped tools and fields go only to owner accounts. Others get nutrition-only runs and training cards rendered by code. Enforcement runs at claim time and on every MCP call, with provenance flags on every derived field and token revocation on withdrawal or disconnect. |
| high | Anthropic's Agent SDK policy bars third parties from offering claude.ai login or rate limits without approval. jevi's agents run on users' own, possibly subscription-authenticated, Claude Code. | Accepted by Juan on 2026-12-09: no email, no gate. jevi never reads, displays or schedules on plan limits, and the product works fully without AI if this ever has to change. |
| high | Judges without a paired runner never see the agent features. | The deterministic core carries the demo: Hevy analytics, routine write-back with code-made progression proposals, adaptive TDEE, barcode, parser and recipes. The synthetic showcase has pre-generated AI outputs, plus a video. Pairing is one command with English messages, verified on clean macOS and Linux by Jan 4. |
| high | duckhunt-runner 0.48.0 won't start without a duckhunt credential, so no public user can pair. | R1a ships alone as 0.49.0 on Dec 17, with no protocol dependency. Tests cover a clean config and legacy regression, plus a fresh-user setup smoke test. The slip limit is Dec 21. |
| high | Capacity: about 63 focused days on a single integrator over the holidays. An M8-core slip eats the float. | P4 goes interface-first with a fake host, so J5 runs in parallel. duckhunt is off the critical path (S0 plus the P1 side only; D1 after Labs). The J6b lane opens only after the Dec 29 kill-switch. Every gate falls on a weekday, and there is an explicit cut order. Float is about 3 weekdays. |
| high | duckhunt prod's DCR accepts javascript: redirect URIs that the consent page navigates to: one-click XSS on any origin running this code. The previous plan would have lifted it into the public kit. | S0 hotfixes duckhunt prod on Dec 10–11. oauth-as ships the 'runner' and 'https' redirect policies, checked at register, authorize and decision. jevi enforces CSP. A conformance case expects 400. |
| high | GDPR Art. 9 data that meets four AEPD Art. 35.4 criteria makes a full EIPD mandatory; a DPIA-lite would not be enough. | A full EIPD (AEPD method) and the Art. 30 record are done before friends' accounts on Jan 12. Legal texts are final by Dec 17, with a versioned consent ledger, export and delete, retention limits and an extended disclosure. |
| medium | Rogue-runner pairing: an attacker's DCR client with a spoofed name could receive a user's runs, photos and run tokens. | A redirect allowlist (own-origin OOB plus loopback only), runner-only resource at /authorize, and run-bound /mcp tokens. Machines stay pending until confirmed in the wizard; at most 2 machines per user; an in-app notice with revoke on every pairing. Consent copy shows DCR age and the redirect, the OOB page warns, and there is a conformance case. |
| medium | Scoped attachment Read could widen file access through the run's cwd or the user's additionalDirectories under dontAsk. | cwd is the per-run attachments dir. User Read allows and additionalDirectories are mirrored into denies, failing closed. A probe covers additionalDirectories and a planted scratch file. If the probe is red, photos go through MCP only. |
| medium | Cookie tossing from same-site *.mier.info siblings (including an anonymous upload drop) could bind a victim's Hevy account to an attacker's jevi account. | __Host- session and state cookies, duplicate-cookie rejection, state bound to the session, and Sec-Fetch-Site same-origin on fetch writes. UNIQUE(hevy_user_id) with re-link confirmation, nohtml on 0x0, and a dedicated domain before any store launch. |
| medium | Prod secrets in a 0644, Syncthing-synced ~/dev/.env are readable by read runs on Juan's fa daemon, which have web access. | jevi's env lives at /home/mier/secrets/jevi.env (0600, unsynced) and is denied per machine. A generic .env read deny lands with D1. Secret-box ciphertexts are kid-prefixed for rotation. |
| medium | Moving runner-protocol into platform could create a two-repo tax and duckhunt prod regressions: fixture churn, broken worktrees, discovery feature drift, and deploy-on-stop shipping a platform branch. | Split ownership: duckhunt keeps a shim plus its goldens and version lock. Explicit DUCKHUNT_V0_FEATURES with a 0.50-vs-0.48 test. Deploy guards with the golden subset, worktree-only M8 work, and two-source vendoring with origin/main provenance. |
| medium | New platform packages break the frozen-lockfile Docker and CI builds of sis and carreterinas at their next submodule bump. | Negated workspace globs for the kit packages before any bump. The conformance daemon is passed as a daemonDist path, not a devDependency. Consumer CI keeps its frozen installs. |
| medium | Upgrading or pairing on fa with setup restarts the daemon and kills in-flight duckhunt runs; a legacy update-relay regression could strand updates. | Upgrade only through duckhunt's draining web update, and add platforms with login --as (hot reload), never setup. Legacy-cable regression tests in 0.49.0, documented rollback to 0.48.0, maxConcurrent 4, and jevi-demo paused outside generation. |
| medium | Trademark: 'jevi' is a Spanish sound-alike of HEVY, reportedly registered by Hevy Studios S.L. | The name stays (binding). Ask Hevy in writing on Dec 10, verify EUIPO and OEPM, use 'companion for Hevy' titles, file no competing mark, keep a fallback store name, and buy the final domain only after Hevy's reply. |
| medium | An incomplete disconnect purge could leave Hevy-derived prose, routine proposals, run text or backups behind. | hevy_derived provenance on every row and bundle field, and a cascade that includes Hevy-derived runs. purge-hevy --all for app-level termination, a deletion ledger re-applied on restore, and the 28-day backup age-out stated in the policy. |
| medium | Copies outside jevi (local Claude Code transcripts, runner attachment folders, /feedback sharing) undercut deletion promises and Hevy's retention disclosure. | The disclosure names them, with periods. Attachment folders are deleted per segment on v0 platforms. The provider is shown per machine and card, and jevi's promises are scoped to what jevi holds. |
| medium | Publishing formerly private duckhunt and mier id code in public platform. | A public-code audit (grep for hosts, emails, tokens and internal refs; gh secret scanning; review of the moved diff) before each lifted package's first push. |
| medium | Prompt injection through photo text, OFF names or user text, and direct /mcp calls by the runner owner. | No shell, web or memory; reads only in the attachments dir; capped, control-stripped JSON fields. Writes are proposals validated by schema, Atwater, ranges and anchors, rendered as plain text, with REST-grade limits on /mcp. |
| medium | Photo calorie estimates are imprecise, and restrictive targets could harm users with eating disorders. | Gram ranges, macros computed in code, one clarifying question, user confirmation and learned priors. Kcal floors, rate and step caps, a resource message after 3 or more complete days below the personal energy floor, age 16+, and an EIPD risk entry. |
| medium | Store review (C1) can't exercise the BYO-runner features, and health and legal-entity requirements could block listing. | A nightly-reset review account owned by Juan on a separate API-key runner, review notes and video, and mier id sign-up for deletion. The Play Health apps and Health Connect declarations, plus an Apple 5.1.1(ix) check before submission. |
| medium | Post-Labs changes to jevi prod disrupt judging (Jan 14–27). | Prod is frozen on a labs tag with the Stop hook off until Jan 27. C1 runs on a branch with a staging vhost, and jevi gets no D2 submodule bumps before Jan 27. |
| medium | The D3 rename migration in duckhunt prod: agent_run can't be recreated, raw SQL names the tables, and the package's column nullability differs from the physical schema. | Core specs match duckhunt's physical nullability, with a PRAGMA table_info test and a NULL check on the prod snapshot. A raw-SQL ratchet, then ALTER TABLE RENAME, rehearsed with foreign_key_check, integrity_check, row counts and the full suite. |
| low | HEIC/HEIF/AVIF meal photos would keep EXIF and GPS through the lifted stripper. | prepareImage allows only JPEG, PNG and WebP for meals, and the client re-encodes to JPEG. A test asserts that no Exif, XMP, eXIf or tEXt survives, and only stripped bytes are stored. |
| low | Users' own Claude settings, hooks and CLAUDE.md affect jevi runs (read runs load user settings). | Prompts are self-contained, output is validated server-side with retry, and the onResult artifact check requeues once. This is documented in the pairing guide. |
| low | Non-commercial licences constrain monetisation and contributions. | jevi stays free with no ads. Each package has its own licence file. Revisit before any monetisation; contributions would need a CLA. |
