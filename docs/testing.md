# Testing

Two suites, deliberately different in kind — unit tests for pure logic,
integration tests for everything that touches a real system.

## Unit (`npm test`, `npm run test:coverage`)

`test/unit/**` — fast, no Postgres, no network, no anvil. These cover the
logic that's genuinely pure or provider-mockable:

- `chain/retry.test.ts`, `chain/rangeFetcher.test.ts` — backoff
  classification, adaptive chunk shrink/grow.
- `chain/deployBlock.test.ts` — the `eth_getCode` binary search, against a
  mocked provider.
- `indexer/decode.test.ts` — event decoding against TPYStaking's _real_ ABI
  (not a synthetic one), including the BigInt/`Result`-extends-`Array`
  serialization edge case.
- `indexer/reorg.test.ts` — the common-ancestor walk-back algorithm, injected
  with fake stored/canonical hash lookups.
- `bot/adminRules.test.ts`, `bot/formatMessage.test.ts` — alert matching
  (including a near-`uint256`-max `BigInt` comparison) and message formatting.
- `common/json.test.ts` — the BigInt-safe JSON serializer.

### Two levels of testing, and what the coverage gate actually gates

This repo has two kinds of test, deliberately covering different things:

1. **Deterministic logic** (the modules listed above) — pure functions or
   functions that only need a mocked provider/context. Fast, no external
   dependencies, safe to gate strictly.
2. **Everything that talks to Postgres, RPC, or Telegram** — DB repositories,
   API routes, bot commands, the sync/snapshot loops' orchestration,
   entrypoints. This is thin wiring around external systems; the thing worth
   asserting about it is "does it work against the real thing," which is
   exactly what the integration suite does, against a real DB and a real
   anvil fork.

The coverage gate (`vitest.config.ts`) is scoped to just the first group, via
an explicit `include` list of 9 files — not `src/**/*.ts`. This is a
deliberate split, not an exclusion of anything inconvenient: a directory-wide
gate would either force testing the second group's wiring twice (once for
correctness via integration tests, once to satisfy a line-coverage number
that doesn't actually verify wiring correctness) or silently lower the bar
with excludes. Scoping the _include_ list instead keeps 80% meaningful for
exactly what it gates — the same reasoning `.github/workflows/ci.yml`
restates directly above the gate step, since that's the file someone
auditing "is this metric legit" would actually open.

To see the real, total number — everything above, unit and integration
tests combined, across the whole `src/` tree, gate-free — run
`npm run test:coverage:full` (needs Postgres + anvil, same as the
integration suite; CI runs it as an extra, non-gating step in the
`integration` job and prints it to the log). One thing worth knowing if you
ever touch `vitest.full-coverage.config.ts`: a `coverage` block in a vitest
config does nothing by itself — without `enabled: true` (or a `--coverage`
CLI flag, which `npm run test:coverage` gets via its script definition but
this config doesn't), coverage collection silently never turns on at all.
Found that one the hard way, after a long detour that looked like a
`reportOnFailure`-vs-parallelism bug and wasn't.

## Integration (`npm run test:integration`)

`test/integration/**` — real Postgres (via Docker) and, for the chain-facing
tests, a real `anvil` fork of mainnet. No mocks for the guarantees that are
the whole point of this repo.

Requires:

- `anvil` on `PATH` (install [Foundry](https://getfoundry.sh)).
- A running Postgres reachable via `DATABASE_URL` (`docker compose up postgres`
  works, or any local instance).
- `MAINNET_RPC_URL` — optional locally; `test/integration/helpers/anvil.ts`
  otherwise races a short list of public fallbacks and forks from whichever
  answers a real `eth_getLogs` call first (checked concurrently, each on a
  bounded timeout, so an unreachable candidate can't stall the others). CI
  uses the `MAINNET_RPC_URL` repo secret as the primary path regardless — a
  paid/reliable provider still beats racing public ones for a scheduled job,
  and every public fallback tried so far has its own free-tier limits or
  intermittent outages (see README's "Notes from running this against a
  real chain").

```bash
docker compose up -d postgres
export DATABASE_URL=postgresql://evm_monitor:evm_monitor@localhost:5432/evm_monitor
npx prisma migrate deploy
npm run test:integration
```

Files:

- `syncLoop.backfill.test.ts` — real historical `TPYStaking` events over a
  pinned fork range, plus a from-scratch idempotency check (rewind the
  cursor, reprocess overlapping history, assert no duplicate rows).
- `syncLoop.reorg.test.ts` — mines blocks, snapshots, reverts, and mines a
  _different_ block at the same height (a genuine hash divergence via
  `anvil`'s snapshot/revert, not a simulated one), then asserts the rollback
  lands on the correct common ancestor.
- `snapshotLoop.test.ts` — real `totalStakes`/`poolInfo` reads via
  Multicall3, including a deliberately-reverting call to prove per-call
  failure isolation.
- `api.test.ts` — REST API against a seeded DB via Fastify's `inject()`
  (no anvil needed).
- `bot.test.ts` — command handlers and the notifier against a seeded DB and a
  fake Telegraf context/bot (no real Telegram API needed).

Integration test _files_ run sequentially, not in parallel
(`vitest.integration.config.ts` sets `fileParallelism: false`) — they share
one physical Postgres via a `TRUNCATE`-based `resetDb()`, which isn't safe
under file-level parallelism.

Every anvil-forked test pins a specific block number rather than `"latest"`,
so runs are deterministic and reproducible across CI runs.
