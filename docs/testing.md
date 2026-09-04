# Testing

Two suites, deliberately different in kind — see `PLAN.md`'s testing
strategy section for the reasoning.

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

The coverage gate (`vitest.config.ts`) is deliberately scoped to just these
modules via an explicit `include` list, not `src/**/*.ts`. Everything else —
DB repositories, API routes, bot commands, the sync/snapshot loops'
orchestration, entrypoints — is thin wiring around Postgres/RPC/Telegram and
is covered by the integration suite instead. A directory-wide coverage target
would either force testing that wiring twice or silently lower the bar with
excludes; scoping the _include_ list keeps 80% meaningful for what it
actually gates.

## Integration (`npm run test:integration`)

`test/integration/**` — real Postgres (via Docker) and, for the chain-facing
tests, a real `anvil` fork of mainnet. No mocks for the guarantees that are
the whole point of this repo.

Requires:

- `anvil` on `PATH` (install [Foundry](https://getfoundry.sh)).
- A running Postgres reachable via `DATABASE_URL` (`docker compose up postgres`
  works, or any local instance).
- `MAINNET_RPC_URL` — optional locally; `test/integration/helpers/anvil.ts`
  falls back to a public endpoint if unset. CI uses the `MAINNET_RPC_URL`
  repo secret as the primary path for the same reason a paid/reliable
  provider beats a public one for a scheduled job.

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
