# Config reference

Config is the source of truth for which chains and contracts exist — the
database only stores what's been _observed_ (events, snapshots, cursors). See
[`PLAN.md`](../PLAN.md) for the full rationale. This file documents every
field; [`README.md`](../README.md#adding-your-own-contract) has the short
"add a contract in four steps" version.

## `ChainConfig` (`src/config/chains.ts`)

| Field                  | Type     | Meaning                                                                                                                                                                   |
| ---------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `chainId`              | `number` | EVM chain id.                                                                                                                                                             |
| `name`                 | `string` | Label used in logs.                                                                                                                                                       |
| `rpcUrlEnv`            | `EnvKey` | Name of the env var holding this chain's RPC URL — resolved lazily, so the API/bot processes never need it.                                                               |
| `confirmations`        | `number` | Blocks to wait before a block is treated as final.                                                                                                                        |
| `backfillBufferBlocks` | `number` | Extra margin beyond `confirmations` before LIVE-mode hash tracking starts — see [PLAN.md's BACKFILL/LIVE section](../PLAN.md#how-each-required-guarantee-is-implemented). |
| `maxBlockRange`        | `number` | Starting `eth_getLogs` chunk size; `AdaptiveRangeFetcher` shrinks/grows from here.                                                                                        |
| `pollIntervalMs`       | `number` | How often the sync loop polls for a new head once caught up.                                                                                                              |
| `snapshotIntervalMs`   | `number` | How often the multicall state-snapshot loop runs.                                                                                                                         |
| `multicallAddress`     | `string` | Multicall3 deployment on this chain — `0xcA11bde05977b3631167028862bE2a173976CA11` on nearly every EVM chain.                                                             |

## `ContractConfig` (`src/config/contracts.example.ts`)

| Field               | Type                 | Meaning                                                                                                                                                                                                                                   |
| ------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `key`               | `string`             | Unique label — used in logs, Telegram commands (`/subscribe <key>`), and as the ABI file's basename.                                                                                                                                      |
| `chainId`           | `number`             | Must match a configured `ChainConfig.chainId`.                                                                                                                                                                                            |
| `address`           | `string`             | Contract address.                                                                                                                                                                                                                         |
| `abiFile`           | `string`             | Filename under `src/abis/`.                                                                                                                                                                                                               |
| `deployBlock`       | `number?`            | Backfill start block. If omitted, resolved once via a binary search on `eth_getCode` and cached (`src/chain/deployBlock.ts`) — set it explicitly when you know it, it's one RPC round trip either way but explicit is faster and clearer. |
| `events`            | `string[] \| '*'`    | Which events to index. `'*'` indexes everything in the ABI.                                                                                                                                                                               |
| `adminEvents`       | `string[]`           | Subset of `events` that triggers a Telegram admin alert (role/ownership changes, pauses — whatever counts as "administrative" for this specific contract).                                                                                |
| `largeAmountAlerts` | `LargeAmountAlert[]` | See below.                                                                                                                                                                                                                                |
| `stateReads`        | `StateRead[]`        | See below.                                                                                                                                                                                                                                |

### `LargeAmountAlert`

| Field          | Type     | Meaning                                                                                                                          |
| -------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `event`        | `string` | Event name this rule applies to.                                                                                                 |
| `argName`      | `string` | Name of the decoded arg holding the amount.                                                                                      |
| `thresholdRaw` | `string` | Threshold in the token's base units, as a decimal string (parsed with `BigInt`, never `Number`).                                 |
| `decimals`     | `number` | Used only to render a human-readable amount in the alert message via `ethers.formatUnits` — never affects the comparison itself. |
| `label`        | `string` | Short display name, e.g. `"TPY"`.                                                                                                |

Comparison is `BigInt(decodedAmount) >= BigInt(thresholdRaw)` — see
`src/bot/adminRules.ts`. See the README's [large-withdrawal threshold
section](../README.md#the-large-withdrawal-threshold-is-computed-from-real-history)
for how the shipped TPYStaking value was derived.

### `StateRead`

| Field      | Type         | Meaning                                                  |
| ---------- | ------------ | -------------------------------------------------------- |
| `label`    | `string`     | Key the value is stored under in `state_snapshots.data`. |
| `function` | `string`     | ABI function name — must be `view`/`pure`.               |
| `args`     | `unknown[]?` | Arguments to the call, if any (e.g. a pool id).          |

## Adding a chain

Copy the shape of the existing `chains.ts` entry, point `rpcUrlEnv` at a new
env var name, add that var to `.env.example`. Nothing else in the codebase
changes — every module iterates `chains`/`contracts` generically.

## Adding a contract

1. Fetch its ABI: `ETHERSCAN_API_KEY=... npm run fetch-abi -- MyContract 0x... <chainId>` (falls back to Blockscout if the key is unset).
2. Add a `ContractConfig` entry — minimally `key`, `chainId`, `address`, `abiFile`, `events`. Everything else defaults to "nothing" (`adminEvents: []`, `largeAmountAlerts: []`, `stateReads: []`).
3. If you want a large-amount alert, run a percentile analysis like `scripts/compute-withdraw-threshold.ts` against the relevant event rather than guessing a threshold.
4. Restart the indexer — `deployBlock` resolves itself on first run if you didn't set one.
