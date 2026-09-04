# PLAN.md — EVM Event Monitor

> Language note: this document (and the repo's README/comments) will be written in **English** — the stated audience is freelance clients and technical interviewers, most of whom are not Russian-speaking. This is a default, not a constraint from you; say the word and everything flips to Russian.

## Context

This is a portfolio repository, not a production SaaS. The thing being sold to a reader (client or interviewer) is not "an indexer" — plenty of those exist — it's evidence that the author understands the _hard, unglamorous_ parts of running one against a real chain: reorgs, idempotency, restart recovery, RPC rate limits, finality, multichain. Every architectural choice below is made to keep those six problems front and center, visible in code, and covered by tests that hit a real contract (`TPYStaking`, mainnet `0x3eeEe941402D2455926c3230dc2F1626a9E50cdA`) rather than mocks. Feature breadth is deliberately kept small — no UI, no complex auth, no extra chains beyond what's needed to _prove_ multichain — so the infra quality isn't diluted.

Decisions locked in from your answers:

- Ethereum mainnet ships now; Arbitrum One goes in as a second real network as soon as you send the `TPYStaking` address (config already has the slot — see Multichain below).
- Telegram subscriptions are **per contract**, not per watched address.
- Admin-action alerts are a **separate opt-in** (`/admin_alerts`), independent of event subscriptions.
- CI integration tests fork mainnet from `MAINNET_RPC_URL` (repo secret) as the primary path, falling back to a public endpoint only if the secret isn't set.
- Deploy blocks come from you (via Etherscan); `eth_getCode` binary search is a fallback for contracts where no block is configured, not the default path.
- License: MIT.

## Architecture

Everything runs as **one codebase, multiple entrypoints** (`run-indexer`, `run-api`, `run-bot`), sharing config, Prisma client, and domain types. Docker Compose runs them as separate containers from the same image. Rationale: separate processes is closer to how you'd actually operate this (indexer crash shouldn't take the API down), but a single package avoids monorepo/workspace overhead that this scope doesn't need.

**Config is the source of truth for chains and contracts — the database is not.** `src/config/contracts.ts` defines an array of chains (chainId, RPC env var, confirmations, poll interval, multicall address) and contracts (chainId, address, ABI file, deploy block or "auto-detect", which events to index, which are "admin" events, large-transfer thresholds, which view functions to snapshot). The DB only stores what was _observed_ (events, snapshots, cursors), keyed by `(chain_id, address)`. This avoids a whole class of bugs where a `contracts` DB table drifts out of sync with the config that's actually driving the code, and it means adding a chain or contract is a config diff, not a migration. `contracts.example.ts` ships with only `TPYStaking` + `TPY` on mainnet populated; the file's comments show exactly what a second chain entry looks like, so the multichain capability is legible even though only one chain is live.

### Modules (`src/`)

- **`chain/`** — `ProviderFactory` (ethers v6 `JsonRpcProvider` per chain), `withRetry()` (exponential backoff + jitter, classifies retryable vs fatal RPC errors), `AdaptiveRangeFetcher` (does the `eth_getLogs` chunking: starts at configured max block range, halves on "range too large"/timeout errors, grows back after N consecutive successes), `MulticallClient` (thin wrapper around Multicall3's `aggregate3`, decodes each call independently so one failing call doesn't kill the batch).
- **`indexer/`** — the sync loop, one instance per configured chain, run concurrently. Owns reorg detection/rollback and cursor advancement. This is the core of the "must-solve" list; detailed below.
- **`snapshot/`** — a ticker (interval or block-count based, per chain) that runs the configured multicall reads for each contract and writes a row to `state_snapshots`.
- **`db/`** — Prisma client singleton + one repository per table (`EventsRepo`, `SnapshotsRepo`, `CursorRepo`, `SubscriptionsRepo`). Repositories are the only code that imports `@prisma/client` types, so schema changes don't leak into business logic.
- **`api/`** — Fastify. Chosen over Express: native JSON schema validation for query params (useful for a filters+pagination endpoint), and it's the more common choice in new TS backends, which is a small "current" signal to a technical reviewer.
- **`bot/`** — Telegraf. Command handlers are pure functions of `(ctx, deps)` so they're unit-testable without hitting Telegram's API. Notification delivery is a **polling outbox**, not Postgres `LISTEN/NOTIFY`: a `telegram_notify_cursor` table tracks the last `events.id` the bot has pushed per chat, a loop reads new rows past that cursor, formats, sends, advances. This is deliberately boring — it survives bot restarts for free (the cursor persists) and is trivial to unit-test, versus `LISTEN/NOTIFY` which needs a live connection and loses events sent while disconnected. Two guards prevent flooding a new subscriber with history: (1) `/subscribe` and `/admin_alerts` initialize that chat's `telegram_notify_cursor` to the **current** `MAX(events.id)`, not zero, so only events that happen after subscribing are ever pushed; (2) the notifier loop for a given chain is a no-op entirely while that chain's `indexer_cursor.caught_up` is `false` — see Reorgs/backfill below — so events discovered by backfill are never mistaken for live activity, regardless of when someone subscribed.
- **`common/`** — logger (pino), shared types, typed error classes (`RetryableRpcError`, `ReorgDetectedError`, etc.).

## Database schema

Postgres via Prisma. All monetary/large-integer values (`amount`, `totalStaked`, ...) are stored as `Decimal`/string, never as JS `number` — EVM values routinely exceed `Number.MAX_SAFE_INTEGER`.

```
indexer_cursor
  chain_id            BigInt   PK
  last_block           BigInt
  last_block_hash       String?   -- null while BACKFILL; set once LIVE mode is first entered
  caught_up             Boolean  default(false)   -- recomputed each tick: head - last_block <= confirmations + buffer
  updated_at            DateTime

processed_blocks                    -- reorg-detection window — LIVE mode only, see below
  chain_id, block_number             PK (composite)
  block_hash                         String
  parent_hash                        String
  processed_at                       DateTime
  -- index (chain_id, block_number) is the PK itself; pruned to the last
  -- `confirmations + buffer` blocks per chain by the sync loop.

events
  id                    BigSerial PK
  chain_id              BigInt
  contract_address       String
  event_name             String
  block_number            BigInt
  block_hash               String
  block_timestamp            DateTime  -- see "backfill timestamp batching" below
  tx_hash                     String
  log_index                    Int
  args                          Json    -- decoded, ABI-typed values as strings
  raw_topics                      String[]
  raw_data                          String
  created_at                          DateTime
  UNIQUE (chain_id, tx_hash, log_index)          -- idempotency key
  INDEX  (chain_id, contract_address, event_name, block_number)  -- REST filter queries
  INDEX  (chain_id, block_number)                -- reorg rollback deletes ("delete where block_number >= X")

state_snapshots
  id                    BigSerial PK
  chain_id, contract_address, block_number, block_timestamp, data (Json), created_at
  INDEX (chain_id, contract_address, block_number DESC)   -- "latest snapshot" is the hot query

telegram_subscriptions
  id, chat_id, chain_id, contract_address, created_at
  UNIQUE (chat_id, chain_id, contract_address)

telegram_admin_alerts       -- separate opt-in, same shape as above
  id, chat_id, chain_id, contract_address, created_at
  UNIQUE (chat_id, chain_id, contract_address)

telegram_notify_cursor
  chat_id               PK
  last_event_id          BigInt
```

Why the `UNIQUE(chain_id, tx_hash, log_index)` on `events` and not something derived (e.g. a hash column): it's the natural identity of an EVM log — reprocessing the same block twice (restart, or a chunk retried after a timeout that actually succeeded) produces the exact same tuple, so an `INSERT ... ON CONFLICT DO NOTHING` makes the whole pipeline idempotent without any extra bookkeeping.

No GIN index on the `args` JSONB column: the REST API filters by chain/contract/event name/block range, never by an arbitrary key inside decoded args, so a GIN index would be pure write-cost with no matching read pattern. Noted in code as the place to add one (`@@index([args], type: Gin)`) if that filter ever gets built.

**`block_timestamp` is filled per unique block, not per event or per block-in-range.** A backfill chunk covers up to a few thousand blocks via one `eth_getLogs` call, but a contract's real event density means only a handful of those blocks actually contain a match. After decoding a chunk's logs, the sync loop collects the _distinct_ block numbers that appear in the result set, fetches their timestamps with one `eth_getBlockByNumber(number, false)` per distinct number (batched concurrently — ethers v6's `JsonRpcProvider` coalesces same-tick calls into a single JSON-RPC batch request), and joins them back onto the event rows before insert. Worst case this is bounded by "number of blocks that ever contained a matching event across the whole history," never by the size of the block range scanned.

## How each required guarantee is implemented

- **Reorgs — two explicit modes, not one code path pretending to be both.**
  - **BACKFILL** (`head - last_block > confirmations + buffer`): the loop only moves in block-number space. It chunks `eth_getLogs` over wide ranges and advances `indexer_cursor.last_block` by block number alone — it never calls `eth_getBlockByNumber` per block and never writes to `processed_blocks`. Doing otherwise would mean ~1.5M header fetches to backfill `TPYStaking`'s history, for a class of reorg (>`confirmations` deep) that does not happen on mainnet. This is the mode that dominates the first run.
  - **LIVE** (`head - last_block <= confirmations + buffer`): the loop switches to processing in small increments and, for every block it processes, records `(number, hash, parent_hash)` into `processed_blocks` and checks the newly-fetched block's `parentHash` against the stored hash of `last_block`. Mismatch ⇒ walk backwards through `processed_blocks`, comparing against freshly-fetched canonical hashes, until a common ancestor is found; delete `events`/`state_snapshots`/`processed_blocks` rows with `block_number > ancestor` for that chain in one transaction, reset the cursor (clearing `last_block_hash` is not needed — the ancestor's hash is already known), resume forward. `processed_blocks` rows older than `confirmations + buffer` are pruned continuously — the table is a rolling window, not a growing history.
  - The transition is a single comparison re-evaluated every tick (`caught_up` on `indexer_cursor`), not a persistent irreversible flag: a long outage can legitimately drop a chain back into BACKFILL for its catch-up range, and that's correct — the gap is stale history, not something requiring hash-by-hash verification either.
  - Covered by a unit test with a mocked provider that serves a forked history (LIVE-mode walk-back logic), and an integration test that uses `anvil`'s snapshot/revert to force a real reorg on a live-mode fork and asserts the DB converges to the new canonical chain.
- **Idempotency.** The `UNIQUE(chain_id, tx_hash, log_index)` constraint + `ON CONFLICT DO NOTHING` upsert on `events`. Cursor and `processed_blocks` writes happen in the same transaction as the event inserts for a chunk, so a crash mid-chunk leaves the DB at a consistent prior state, not a partial one — the next run just reprocesses that chunk safely.
- **Restart recovery.** `indexer_cursor.last_block` is read at startup per chain; the sync loop resumes at `last_block + 1`, in whichever mode (`caught_up`) that position implies. No in-memory state is load-bearing.
- **RPC limits.** `AdaptiveRangeFetcher` chunks `eth_getLogs` ranges and shrinks/grows the chunk size based on provider responses; `withRetry` classifies errors (429/timeout/`ECONNRESET`/5xx ⇒ retry with exponential backoff + jitter; malformed-request/4xx-other ⇒ fail fast and surface, not loop forever). The per-unique-block timestamp fetch (see schema section) goes through the same retry/batching path.
- **Multichain.** One `SyncLoop` class, instantiated once per entry in `config.chains`, run concurrently with fully independent cursors and BACKFILL/LIVE state (keyed by `chain_id`). Ethereum mainnet is the first live entry; Arbitrum One's `TPYStaking` address is a pending config value from you — once supplied, it's a second entry in `contracts.example.ts`, zero code changes. The cursor-independence integration test then runs against **two real networks** (mainnet + Arbitrum) rather than a spoofed-`chain-id` double-anvil setup, so it's proving the real thing, not a stand-in for it.
- **Finality.** `chains[].confirmations` (config default: 12 for mainnet; Arbitrum's value to be set once that chain is added — its sequencer/L1-finalization characteristics call for a different default than a plain PoW/PoS confirmation count, worth a short doc note when it lands). The sync loop's BACKFILL/LIVE boundary and its "never process past `head - confirmations`" rule are the same mechanism described above — finality isn't a separate code path, it's the threshold that mode transition is defined by.
- **Notification correctness (not in the original six, but the same class of bug).** A notifier that naively pushes "any new event row" would spam a fresh `/subscribe` with the entire indexed history the moment BACKFILL finishes, and would misreport historical events discovered during a post-outage catch-up as live activity. Fixed by the two guards described in the `bot/` module above: per-chat cursor initialized to `MAX(events.id)` at subscribe time, and the notifier loop gated on `indexer_cursor.caught_up`.

## Directory structure

```
evm-event-monitor/
  src/
    config/         chains.ts, contracts.example.ts, env.ts
    abis/           TPYStaking.json, ERC20.json, Multicall3.json
    chain/          providerFactory.ts, retry.ts, rangeFetcher.ts, multicall.ts
    indexer/         syncLoop.ts, reorg.ts, decode.ts
    snapshot/         snapshotLoop.ts
    db/                 client.ts, eventsRepo.ts, snapshotsRepo.ts, cursorRepo.ts, subscriptionsRepo.ts
    api/                 server.ts, routes/events.ts, routes/state.ts, routes/health.ts
    bot/                  bot.ts, commands/, notifier.ts
    common/                logger.ts, types.ts, errors.ts
    run-indexer.ts, run-api.ts, run-bot.ts
  prisma/          schema.prisma, migrations/
  test/
    unit/            chunking, retry, reorg, decode, bot-commands
    integration/     anvil-based: backfill against real TPYStaking history, reorg simulation, two-chain cursor independence, API against seeded DB
  scripts/            fetch-abi.ts (Etherscan → src/abis/*.json)
                      compute-withdraw-threshold.ts (percentile analysis → config default)
  docker/            Dockerfile
  docker-compose.yml            -- default services: postgres, migrate, indexer, api
                                 -- bot service tagged `profiles: [bot]`, opt-in only
  .github/workflows/ci.yml
  .env.example, .gitleaks.toml, README.md, PLAN.md
```

## Work plan (each stage ends in a runnable state)

0. **Scaffolding.** `package.json`, TS config, ESLint/Prettier, Prisma schema + first migration, Dockerfile, `docker-compose.yml` with Postgres + migration job + a stub API that only serves `/health`; bot service present but on the `bot` profile from the start (never accidentally part of default `up`). → `docker compose up` boots a DB and a health endpoint, no Telegram token required.
1. **Chain layer.** Provider factory, retry wrapper, adaptive range fetcher, config loader, ABIs fetched from Etherscan for `TPYStaking`/`TPY` (`scripts/fetch-abi.ts`). Unit tests for chunking/backoff logic. → a dev script can fetch real logs from mainnet.
2. **Indexer core.** Sync loop with explicit BACKFILL/LIVE modes, event decoding + idempotent storage, per-unique-block timestamp batching, cursor persistence, `caught_up` computation, LIVE-mode reorg detection/rollback via `processed_blocks`. Unit tests (mocked provider, both modes) + first integration test (anvil fork pinned to a fixed block, real historical `TPYStaking` events; separate reorg-simulation test via snapshot/revert once caught up). → indexer container actually fills `events` from mainnet, BACKFILL → LIVE transition observable in logs.
3. **State snapshots.** Multicall-driven snapshot loop + storage + tests. → snapshots populate on a schedule.
4. **REST API.** Events (filtered, paginated), state, health endpoints (health includes per-chain `caught_up`/lag); integration tests against a seeded test DB. → full read API over real indexed data.
5. **Telegram bot.** `/subscribe`, `/unsubscribe`, `/admin_alerts`, notifier polling loop gated on `caught_up` with per-chat cursor initialized at subscribe time, admin-event + large-withdrawal detection rules. `scripts/compute-withdraw-threshold.ts` runs once against mainnet history (decoding `Withdraw` logs with the Stage-1 ABI) to set the shipped 95th-percentile default. Unit tests for detection rules, cursor-init/caught_up gating, and command handlers. → live notifications end to end, bot only starts with `docker compose --profile bot up`.
6. **Multichain + hardening.** Once you've sent the Arbitrum `TPYStaking` address: add it as a real second `chains`/`contracts` entry, point the cursor-independence integration test at both real networks. Harden retry/reorg edge cases; finish `docker-compose.yml` (default: postgres+migrate+indexer+api; `bot` profile opt-in); GitHub Actions CI (lint, typecheck, unit tests + coverage gate as one job; anvil-based integration tests as their own separate job — still required to pass, just reported and gated independently of the coverage number; gitleaks). → CI green, full stack up from a clean clone with one command.
7. **Docs.** README (architecture, quick start, config reference including compose profiles, and — explicitly — a section mapping each required guarantee to the code and test that proves it). Final pass.

## Testing strategy

- **Unit (Vitest):** chunk-size adaptation, retry classification/backoff timing, BACKFILL/LIVE mode transition, reorg common-ancestor walk-back, event decoding, block-timestamp batching (unique-blocks-only), bot command handlers (mocked Telegraf context), notify-cursor init + `caught_up` gating, admin/large-withdrawal rule matching.
- **Integration (Vitest + anvil):** `anvil --fork-url $MAINNET_RPC_URL --fork-block-number <pinned>` — pinned to a specific historical block, not "latest", so runs are deterministic and RPC responses are cacheable/reproducible across CI runs. Tests run backfill against a bounded real historical `TPYStaking` range, simulate a reorg via anvil snapshot/revert once in LIVE mode and assert convergence, and (once Arbitrum's address is in) prove cursor independence against two real networks rather than a spoofed second chain. REST API integration tests run against a seeded Postgres test database.
- **CI RPC:** `MAINNET_RPC_URL` repo secret is the primary path; if it's unset (e.g. a fork of the repo without secrets configured), the workflow falls back to a public endpoint (e.g. PublicNode) so the job still runs rather than being skipped — pinned-block determinism matters more with a shared public endpoint, not less.
- **Coverage:** unit tests are the coverage surface — `vitest --coverage` (v8 provider) with an ≥80% gate lives in the unit-test CI job. Integration tests run as their own job, expected to pass, but are not part of the coverage computation — mixing them in would make the number reflect "did a fork happen to be reachable" as much as "is the logic tested."

## Decisions made without blocking on you (flag if you want them changed)

- Package manager: npm (fewer assumptions for anyone cloning without pnpm installed).
- REST API: Fastify.
- License: MIT.
- Docker Compose profiles: default `docker compose up` = postgres + migrate + indexer + api, no Telegram token needed. Bot is `--profile bot`, documented as opt-in in the README's quick-start.
- Large-withdrawal threshold: not a placeholder — `scripts/compute-withdraw-threshold.ts` decodes historical `Withdraw` events for `TPYStaking` and sets the shipped config default to the 95th percentile of observed amounts (Stage 5, needs Stage 1's ABI). Still fully overridable per contract/event in config.
- ABI acquisition: `scripts/fetch-abi.ts` pulls verified ABI from Etherscan's public API (no key required for basic use) during Stage 1, rather than you pasting it manually.
- Deploy blocks: taken from what you send via Etherscan; `eth_getCode` binary search remains as the fallback path for any contract configured without an explicit block, not the primary mechanism.

## Open questions (non-blocking)

1. Arbitrum One `TPYStaking` address — send it whenever you have it; Stage 6 is where it gets wired in as a real second chain and the multichain test moves from spoofed-chain-id anvils to two real networks.
2. Arbitrum's `confirmations` default: mainnet ships at 12. Arbitrum One's finality characteristics (sequencer + L1 settlement) call for a different number — I'll propose one when the address lands unless you already have a value in mind.
