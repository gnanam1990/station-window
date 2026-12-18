# Station Window

Forecast-desk evidence workflow for Delphi competition markets. Resolves literal
market rules to exact weather stations and permitted sources, captures dated
observations, evaluates typed predicates, drafts citation-backed factual notes,
routes them through editorial approval, and — only when independently authorized
and eligible — dispatches evidence through the official Delphi SDK while
reconciling remote judgment and bounty state.

## Stack

- Node ≥ 20, TypeScript, Fastify 5, React 18 + Vite 6
- PostgreSQL 17 via `pg` (docker-compose, bound to loopback)
- `@gensyn-ai/gensyn-delphi-sdk` 2.4.x for the live transport (fixture transport
  for local contract tests — fixture evidence is never live evidence)
- Vitest 2 (integration + happy-dom browser tests)

## Quick start (local, no external credentials)

```bash
npm ci
docker compose up -d                      # postgres on 127.0.0.1:55432 (named volume kept)
npm run migrate                           # applies src/db/migrations
npm run cli -- seed --desk demo             # creates desk + role API keys (printed once)
npm run cli -- catalog                    # seeds station catalogue (NOAA/NDBC, training)
npm run dev                               # API on http://127.0.0.1:8787
```

In other terminals:

```bash
npm run worker                            # ingest/outbox/poll/research loop
npm run web                               # vite dev server; proxies /api → 127.0.0.1:8787
```

For a production-style serve: `npm run build` then `npm run dev` — the API serves
`dist/` directly at `http://127.0.0.1:8787` (no vite needed).

Tests:

```bash
npm test                  # all specs: unit + integration + browser (real PG per file)
npm run test:integration  # DB-backed suites only
npm run test:browser      # UI tests over a real listening server
npm run typecheck && npm run build
```

## CLI

`npm run cli -- <command> [--option value ...]`

| command | purpose |
|---|---|
| `migrate` | apply pending migrations (known-variant upgrade validated by checksum+schema) |
| `seed --desk <slug>` | idempotent desk + role keys |
| `catalog` | seed station catalogue |
| `import-card --desk SLUG --file FILE` | import a market card version |
| `ingest --policy ID` | run one source ingest cycle |
| `evaluate --desk SLUG --binding ID` | evaluate a binding at current time |
| `research` | draft grounded candidates for changed inputs |
| `dispatch --desk SLUG --approval ID` / `outbox` / `poll` | intent → send → remote poll passes |
| `reconcile` | resolve open cases from remote state before resend |
| `replay --desk SLUG --binding ID --as-of TIME` | deterministic re-evaluation at a knowledge instant |
| `export --desk SLUG` | redacted audit export (auditor only) |
| `report --desk SLUG --out FILE` | redacted integration report (versions/times/outcomes) |
| `backup --desk SLUG --out FILE` | full desk backup — **CLI only**, file written `0600` |
| `restore --file FILE --desk SLUG [--replace]` | restore into an empty or (explicitly) replaced desk |
| `doctor` | liveness/readiness, connector lag, quota, open reconciliation |

## Roles

`auditor` (read-only: receipts, export, report), `analyst` (browse, evaluate,
research), `editor` (bindings, policies, approvals, intents), `worker`
(ingest + outbox + reconcile). The audit export and integration report are
auditor-exclusive per the FR-01 read-only auditor scope — analyst/editor/worker
keys get 403.

## Live evidence boundary (read this)

Remote transmission requires **all** of: `SW_MODE=competition`,
`SW_LIVE_SUBMISSIONS=yes`, `DELPHI_BASE_URL`, `DELPHI_API_KEY` — plus an
independently authorized account, accepted terms, and an eligible current market
card verified at gate time. Dev/replay modes and the fixture transport never
transmit. A local run, fixture result, public market listing or queued receipt
is never labelled a live competition judgment (`GET /api/ops/report` →
`evidence.liveCompetition` shows `BLOCKED` with the exact missing dependencies).

Source captures are labelled at ingest: `live` (fetched from the remote endpoint)
vs `historical_replay` (operator-imported retained sample; inline content is
refused in competition mode). NOAA/NDBC realtime2 is read-only public data.

## Ops

- Backup/restore are **local CLI-only** (no HTTP route — they write server files
  and cross desk boundaries). Backup reads under repeatable-read isolation and
  writes `0600`; restore into an existing desk requires `--replace` and holds
  `LEASED`/`SENT_UNKNOWN`/`REMOTE_KNOWN` intents pending remote reconciliation.
- `GET /api/ops/doctor` is desk-scoped over HTTP; `npm run doctor` is global.
- `GET /api/ops/export` / `GET /api/ops/report` are auditor-scoped and redacted.

## Layout

```
src/
  app.ts server.ts cli.ts worker.ts   entry points
  auth.ts config.ts seed.ts
  core/                               clock, decimal, units, tz, errors, safeFetch, ids
  db/migrations/                      numbered SQL, checksum-verified
  modules/                            markets, sources, ingest(+ndbc), evaluate,
                                      research, delphi(transport), outbox, projections,
                                      ops, recovery, report
  routes/                             HTTP surface
  web/                                React workbench (inbox, detail, queue, receipts)
  worker/loop.ts                      role loop
test/                                 unit, integration (real PG), browser (happy-dom)
deploy/compose.app.yml                api+worker overlay on the postgres compose
Dockerfile                            ui-build + runtime stages
```

See `docs/RUNBOOK.md` for the operator runbook and `evidence/` for captured
module/test evidence.

## Stormproof: ask the claim (OpenUI)

Stormproof is an "ask the claim" screen built on the desk's own evidence code.
A homeowner (signed in as an analyst or editor) asks a question about a storm
claim, and the answer arrives as a generated screen instead of chat text.

**What OpenUI does here.** The server sends the model only references (ids
and statuses, never figures). The model returns an
[OpenUI Lang](https://github.com/thesysdev/openui) program that picks and
orders read-only components:

| Component | Shows |
|---|---|
| `StormProofCard` | Peak gust, precipitation and sample counts for the loss date's local day at the resolved station, and whether the peak meets the trigger the policyholder typed |
| `ObsTable` | Every station capture, with the reason each excluded one does not count |
| `CitationNote` | A factual note for the adjuster: station, window, measurements, source and capture time |
| `StationPick` | Shown when an address matches several stations. Only the person chooses |
| `ContentsTable` | Lowest and highest listed replacement offer per item, with totals |
| `DeadlineList` | Only dates the policyholder typed, with days remaining |
| `EvidenceBadge` | Data source, capture time, and fixture replay vs live. It is required on every screen |

The four demo questions produce four different screens:
- "Did the storm hit my house on 9 June?"
- "Show the proof note for the adjuster"
- "What is my ruined contents list worth?"
- "What dates do I need to hit?"

**Code computes every figure.** `src/stormproof/facts.ts` reuses the desk's
`localDayWindow` (`src/core/tz.ts`) and its exact decimal helpers
(`src/core/decimal.ts`). Components look figures up by reference. Station
resolution follows the desk's alias rule: only a documented alias with
exactly one station resolves.

### Run it

```bash
npm ci
# follow Quick start above (Postgres, migrate, seed), then:
SW_CLOCK_FROZEN_AT=2026-06-12T15:00:00Z SW_ASK_DELAY_MS=120 npm run dev
npm run web     # open http://127.0.0.1:5173/#/claim/claim-demo-1, sign in with the analyst key
```

`SW_CLOCK_FROZEN_AT` puts "today" a few days after the synthetic storm, so the
typed deadlines are still open. `claim-demo-2` shows the ambiguous-station case.

- **Replay (the default, no key):** streams the code-built program for the
  question's intent.
- **Live generation:** set `GENERATION_MODE=live`, `THESYS_API_KEY` and
  `MODEL_NAME` (optionally `MODEL_BASE_URL`, default `https://api.thesys.dev/v1`).
  The validator then checks every model program, and any invalid output or
  provider failure falls back to the code-built screen, labelled.

Tests: `npx vitest run test/unit test/browser/claim-ask.spec.tsx` (no
database), plus `test/integration/stormproof-ask.spec.ts` (Postgres; runs in
CI). After changing a replay screen, run `npm run replay:write`.

### Monid (paid) — fixture mode only

The land-weather and price data are **synthetic fixtures** shaped as Monid
responses: Weather Underground station history in `fixtures/monid/wu-history/`
and product offers in `fixtures/monid/prices/`.
- `MONID_MODE=fixture` (default) reads them.
- `MONID_MODE=live` is a clearly marked switch that is **blocked in code**:
  every call throws `MonidLiveBlocked`, and the route answers `503
  monid_live_blocked`.
- Wiring a real transport needs the owner's approval for paid calls, plus a
  check of Monid's real response shapes against the zod schemas in
  `src/stormproof/monid.ts`.

### Guardrails

- The validator (`src/stormproof/program.ts`) fails closed. It rejects:
  - unknown components or ids
  - any action, Query, Mutation or state
  - partial or reordered lists
  - storm figures for an unresolved station
  - a screen without the `EvidenceBadge`
  - a note key that does not fit the facts (for example "choose your station"
    on an address that already resolved)
- The model writes no prose. Titles and notes are keys into sentences the
  desk owns, so it cannot state a figure, claim coverage, give safety advice,
  call fixture data live, or name a station.
- Generated screens have no write actions. `StationPick` buttons are host
  controls that re-ask with the person's choice, and the server accepts only
  a choice from that address's candidates.
- The model never receives the question's digits, station ids, prices or
  dates. The question is fenced as `<untrusted>`.
- Unvalidated model text never reaches the browser: live mode streams only a
  progress count.
- Nothing here files, submits or decides a claim, or contacts an insurer.

### Limits (honest)

- **All data is synthetic:** claims, stations, Weather Underground history and
  prices. There is no real land-weather feed yet, and no Monid call has ever
  been made.
- Monid data is not imported into the desk's observation store
  (`/api/observations/import`). Facts are computed straight from the fixtures.
- **Live Thesys generation was not run against the real API.** It is tested
  with a fake provider only.
- Intent is keyword-based.
- Claims live in a fixture file, not in Postgres.
- Wind gust is compared only when the trigger unit is mph. Any other unit is
  shown as "not compared".
- "Listed total" is a range of listed offers, not a valuation. Deadlines are
  only what the policyholder typed. The desk knows no policy or legal
  deadlines.
