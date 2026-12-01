# EVM Event Monitor

[![CI](https://github.com/SuleymanyanArkadi/evm-event-monitor/actions/workflows/ci.yml/badge.svg)](https://github.com/SuleymanyanArkadi/evm-event-monitor/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**Know what happens in your smart contract without watching a block explorer.**
This service collects your contract's events into your own database and delivers
them through a REST API and Telegram alerts. It is built to survive the things
that usually cause missing or duplicate data: chain reorganizations, restarts
and RPC provider limits.

<!-- Demo GIF: save it as docs/demo.gif, then uncomment the next line. -->
<!-- ![Demo](docs/demo.gif) -->

## What problem it solves

- A DeFi, staking or token project needs its on-chain activity in a database for
  a dashboard, report or backend.
- A team wants a Telegram message when an admin action or a large withdrawal
  happens.
- An existing script misses events or records them twice.

## Features

- Backfills the full history, then follows the chain live
- Rolls back and re-indexes after a chain reorganization
- Resumes where it stopped after a restart, without duplicates
- Adapts to the `eth_getLogs` limits of free and paid RPC providers
- Periodic snapshots of contract state (Multicall3)
- REST API with filters and pagination
- Telegram bot with per-contract subscriptions and admin alerts
- Configured per contract: no code changes to add your own

**Stack:** TypeScript, Node.js, ethers v6, PostgreSQL, Prisma, Fastify,
Telegraf, Docker. The shipped example indexes a real staking contract on
Ethereum mainnet.

## Quick start

```bash
cp .env.example .env
# edit .env: set MAINNET_RPC_URL (Alchemy, Infura, your own node, ...)
docker compose up
```

This brings up Postgres, applies migrations, and starts the indexer and REST
API — no Telegram token required. The provider must serve historical
`eth_getLogs`; some free public endpoints refuse it or allow only very small
ranges, which makes the first backfill slow. Check progress with:

```bash
curl localhost:3000/health
# {"status":"ok","db":"ok","chains":[{"chainId":1,"name":"ethereum","lastBlock":"...","caughtUp":false,...}]}

curl "localhost:3000/events?contractAddress=0x3eeEe941402D2455926c3230dc2F1626a9E50cdA&limit=5"
# real, decoded TPYStaking events; empty until the backfill reaches the first one
```

The Telegram bot is a separate, opt-in profile — it only starts if you ask
for it, and only needs a token if you do:

```bash
# .env: set TELEGRAM_BOT_TOKEN
docker compose --profile bot up
```

## What's actually proved here

| Guarantee            | Implemented in                                                                                                                                                                                 | Proved by                                                                                                                                                                                                                                                          |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Reorgs**           | [`indexer/syncLoop.ts`](src/indexer/syncLoop.ts) (`checkContinuity`, `rollbackToAncestor`, the BACKFILL/LIVE split), [`indexer/reorg.ts`](src/indexer/reorg.ts) (`findCommonAncestor`)         | [`reorg.test.ts`](test/unit/reorg.test.ts) (walk-back algorithm) + [`syncLoop.reorg.test.ts`](test/integration/syncLoop.reorg.test.ts) — mines/snapshots/reverts/re-mines a **real** divergent block on an anvil fork and asserts rollback to the correct ancestor |
| **Idempotency**      | [`prisma/schema.prisma`](prisma/schema.prisma) (`events` unique on `chainId, txHash, logIndex`), [`db/eventsRepo.ts`](src/db/eventsRepo.ts) (`insertEvents`, `skipDuplicates`)                 | [`syncLoop.backfill.test.ts`](test/integration/syncLoop.backfill.test.ts) — reprocesses overlapping real mainnet history and asserts zero duplicate rows                                                                                                           |
| **Restart recovery** | [`db/cursorRepo.ts`](src/db/cursorRepo.ts) — `tick()` always resumes from the persisted cursor, no in-memory state                                                                             | Same backfill test: the cursor is rewound mid-run (a simulated crash/restart) and correctly resumes                                                                                                                                                                |
| **RPC limits**       | [`chain/retry.ts`](src/chain/retry.ts) (backoff + error classification), [`chain/rangeFetcher.ts`](src/chain/rangeFetcher.ts) (`AdaptiveRangeFetcher`, shrinks/grows `eth_getLogs` chunk size) | [`retry.test.ts`](test/unit/retry.test.ts), [`rangeFetcher.test.ts`](test/unit/rangeFetcher.test.ts) — and validated for real: a free RPC tier's 10,000-block `eth_getLogs` cap surfaced during development and is what this code actually handles                 |
| **Multichain**       | [`config/chains.ts`](src/config/chains.ts) (array of chains), one `SyncLoop` instance per chain with an independent cursor/mode, `chain_id` in every composite DB key                          | Structural only: every table and code path is keyed by chain id. Ethereum mainnet is the only configured chain, so two live chains have not been tested                                                                                                            |
| **Finality**         | [`config/types.ts`](src/config/types.ts) (`confirmations`, `backfillBufferBlocks`), `tick()`'s `caughtUp`/`finalTarget` computation — never processes past `head - confirmations`              | `syncLoop.reorg.test.ts` (`confirmations: 0` exercises the LIVE boundary directly), `syncLoop.backfill.test.ts` (asserts the final cursor lands exactly at `head - confirmations`)                                                                                 |

## Reference contract

The shipped example indexes
[`TPYStaking`](https://etherscan.io/address/0x3eeEe941402D2455926c3230dc2F1626a9E50cdA)
on Ethereum mainnet and its `TPY` token — both written by the same author as
this repository; sources are in
[tpy-contracts](https://github.com/SuleymanyanArkadi/tpy-contracts).

## Architecture

```mermaid
flowchart LR
    RPC[("EVM RPC")]
    RPC --> Sync["SyncLoop<br/>BACKFILL / LIVE"]
    RPC --> Snap["SnapshotLoop<br/>Multicall3"]
    Sync --> DB[("Postgres")]
    Snap --> DB
    DB --> API["REST API"]
    DB --> Notifier["Telegram notifier"]
    Notifier --> TG[("Telegram")]
```

Three processes share one image, one Prisma schema, one config module —
`run-indexer` (the `SyncLoop` + `SnapshotLoop` above), `run-api`, `run-bot`.
The database only stores what's been _observed_; config (chains, contracts,
what to index, alert rules) is never mirrored into it. Full rationale,
including the database schema and why each guarantee is designed the way it
is: [`docs/architecture.md`](docs/architecture.md).

## Adding your own contract

1. Fetch its ABI — `ETHERSCAN_API_KEY=... npm run fetch-abi -- MyContract 0xAddress 1` (falls back to Blockscout, no key required, if unset).
2. Add an entry to `contracts.example.ts` (or your own config file): `key`, `chainId`, `address`, `abiFile`, `events`.
3. Restart the indexer — `deployBlock` resolves itself via binary search on first run if you don't set one.

Full field-by-field reference, including alert rules and state snapshots:
[`docs/config-reference.md`](docs/config-reference.md).

## The large-withdrawal threshold is computed from real history

TPYStaking's shipped "large withdrawal" alert threshold
(`largeAmountAlerts` in `contracts.example.ts`) is the 95th percentile of
**every one of the 2,116 real historical `Unstake` events** on mainnet,
computed by [`scripts/compute-withdraw-threshold.ts`](scripts/compute-withdraw-threshold.ts)
decoding real chain data — not a round number picked for the demo. Re-run it
against current history to update the value as the contract's usage pattern
changes.

## Notes from running this against a real chain

- **`liveStep` bypassed the adaptive range fetcher.** LIVE-mode ranges are
  normally tiny (bounded by `confirmations + backfillBufferBlocks`), so its
  log fetch used a raw `provider.getLogs()` call instead of going through
  `AdaptiveRangeFetcher` like backfill does. Against a provider that rejects
  a too-wide `eth_getLogs` range, that call would get classified as
  retryable rather than "shrink and retry," so the sync loop would just keep
  retrying the identical too-wide range forever — stuck, not crashed, easy
  to miss under normal log noise. Fixed by routing it through
  `AdaptiveRangeFetcher.fetchLogs()`: [`syncLoop.ts`](src/indexer/syncLoop.ts),
  [`57e11af`](https://github.com/SuleymanyanArkadi/evm-event-monitor/commit/57e11af).
- **A different free RPC tier's range cap wasn't even recognized as a range
  cap.** blastapi.io's free plan caps `eth_getLogs` at 10 blocks and phrases
  the rejection as plain prose ("up to a 10 block range"), matching none of
  the existing "range too large" detection patterns — so it retried with
  backoff instead of shrinking, 5 slow rounds before failing instead of one
  fast one: [`retry.ts`](src/chain/retry.ts),
  [`f97cc7f`](https://github.com/SuleymanyanArkadi/evm-event-monitor/commit/f97cc7f).
- **drpc.org's free plan rejects `eth_getLogs` ranges over 10,000 blocks** —
  found while running the withdrawal-threshold analysis, which is why
  `compute-withdraw-threshold.ts`'s chunk size is 10,000, not the 50,000
  it started at.
- **Etherscan's API is v2-only now and requires a key** (no more anonymous
  access) — `fetch-abi.ts`'s Blockscout fallback isn't decorative; every
  ABI actually shipped in this repo was fetched through it.
- **Blockscout's free RPC proxy rejects `eth_getBalance` at historical block
  numbers** (only `"latest"` works), which makes it unusable for anvil
  forking regardless of `eth_getLogs` support — found trying to use it as
  a fork source before switching to drpc.org.
- **ethers v6 caches `getBlockNumber()` for ~250ms by default.** Invisible
  at real block times, but broke a reorg-simulation test that mines a block
  and immediately checks the head — fixed with `cacheTimeout: -1` in
  `providerFactory.ts`.
- **CI's first real run failed on the drpc.org fallback**, the same routing
  outage from development — a single public endpoint just isn't reliable
  enough for a scheduled job. `test/integration/helpers/anvil.ts` now races
  three public fallbacks concurrently and forks from whichever answers
  first, rather than trying one and giving up. Building that surfaced two
  more bugs in the health check itself: an unbounded request could hang past
  the test's own timeout, and checking with no address filter tripped an
  unrelated "too many results" limit on a busy contract instead of the
  block-range limit it was meant to catch.

## Testing

`npm test` (fast, no external dependencies) and `npm run test:integration`
(real Postgres + a real anvil mainnet fork, no mocks for the guarantees
above). What's unit- vs. integration-tested and why, plus how to run the
integration suite locally: [`docs/testing.md`](docs/testing.md).

## License

MIT — see [LICENSE](LICENSE).
