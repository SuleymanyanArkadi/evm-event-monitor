# Architecture

## Processes

One codebase and one Docker image with three entrypoints: `run-indexer`,
`run-api` and `run-bot`. They run as separate containers, so a crash in the
indexer does not take the API down, without the overhead of a monorepo.

Config (`src/config/`) is the source of truth for chains and contracts. The
database only stores what has been observed (events, snapshots, cursors,
Telegram subscriptions), so it cannot drift out of sync with the config that
drives the code. Adding a chain or contract is a config change, not a migration.

| Module      | Responsibility                                                               |
| ----------- | ---------------------------------------------------------------------------- |
| `chain/`    | RPC providers, retry with backoff, adaptive `eth_getLogs` ranges, Multicall3 |
| `indexer/`  | One sync loop per chain: backfill, live following, reorg rollback            |
| `snapshot/` | Periodic contract state reads                                                |
| `db/`       | Prisma client and repositories                                               |
| `api/`      | Fastify REST API with JSON-schema validation                                 |
| `bot/`      | Telegraf commands and the notification loop                                  |

## Database schema

The schema is in [`prisma/schema.prisma`](../prisma/schema.prisma).

- `events` is unique on `(chain_id, tx_hash, log_index)`, the natural identity
  of an EVM log. Processing the same range twice inserts nothing new.
- Large integers are stored as decimal strings inside JSON, never as JavaScript
  numbers.
- There is no GIN index on `events.args`: the API does not filter by decoded
  arguments, so the index would cost writes and serve no reads.

## BACKFILL and LIVE modes

The mode is re-evaluated on every tick from the distance between the chain head
and the cursor (`confirmations + backfillBufferBlocks`), so a long outage
correctly drops a chain back into BACKFILL.

- **BACKFILL** moves through wide block ranges and tracks block numbers only.
  Fetching a header for every historical block would be very expensive and
  protects against reorgs deeper than `confirmations`, which are not expected.
- **LIVE** also stores each block's hash and parent hash in `processed_blocks`.
  If a parent hash does not match, the loop walks back to the common ancestor,
  deletes events, snapshots and block rows above it in one transaction, and
  resumes from there. Old rows are pruned, so the table is a rolling window.

In both modes the loop never processes past `head - confirmations`. Events and
the cursor are written in the same transaction, so a crash leaves the database
at the previous consistent state.

## Block timestamps

Timestamps are fetched once per distinct block that contains a matching log, not
once per event or per scanned block.

## RPC limits

`AdaptiveRangeFetcher` halves the `eth_getLogs` range when a provider rejects it
and grows it again after repeated successes. `withRetry` retries transient
errors with exponential backoff and jitter, and fails fast on the rest.

## Notifications

The bot polls the `events` table and keeps a cursor per chat, so delivery
resumes after a restart. A new subscription starts at the latest event id, and
nothing is sent for a chain that is still catching up, so subscribers do not
receive history.

Known limitation: the cursor advances even if Telegram rejects a message. The
error is logged and that notification is not retried.

## Multichain

Each configured chain gets its own sync loop and cursor, and every table is
keyed by `chain_id`. Only Ethereum mainnet is configured today, so running two
live chains side by side has not been tested.
