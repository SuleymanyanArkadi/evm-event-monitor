import type { EnvKey } from './env.js';

/** One blockchain the indexer talks to. Confirmations/buffer define the BACKFILL→LIVE
 * boundary — see docs/architecture.md ("BACKFILL and LIVE modes"). */
export interface ChainConfig {
  chainId: number;
  name: string;
  /** Name of the env var holding this chain's RPC URL — resolved lazily so importing
   * config never requires every chain's RPC to be configured (e.g. the API process
   * doesn't need one at all). */
  rpcUrlEnv: EnvKey;
  /** Blocks to wait before treating a block as final. */
  confirmations: number;
  /** Extra margin beyond `confirmations` before LIVE-mode hash tracking kicks in. */
  backfillBufferBlocks: number;
  /** Initial eth_getLogs chunk size; AdaptiveRangeFetcher shrinks/grows from here. */
  maxBlockRange: number;
  /** How often the live sync loop polls for a new head, in ms. */
  pollIntervalMs: number;
  /** How often the multicall state-snapshot loop runs, in ms — independent of
   * pollIntervalMs since snapshotting is a much lighter-weight, less
   * time-sensitive operation than event indexing. */
  snapshotIntervalMs: number;
  /** Multicall3 deployment on this chain (same address on nearly every EVM chain). */
  multicallAddress: string;
}

export interface LargeAmountAlert {
  event: string;
  /** Name of the decoded event arg holding the amount. */
  argName: string;
  /** Threshold in the token's base units, as a decimal string (BigInt-safe). */
  thresholdRaw: string;
  /** Decimals of the token the amount is denominated in — used to render a real
   * human-readable amount (via ethers.formatUnits) in alert messages, rather than
   * showing the raw base-unit integer or parsing decimals out of a label string. */
  decimals: number;
  /** Short display name for the alert message, e.g. "TPY". */
  label: string;
}

export interface StateRead {
  /** Label the value is stored under in state_snapshots.data. */
  label: string;
  /** ABI function name (must be a view/pure function). */
  function: string;
  args?: unknown[];
}

/** One contract to index. `events: '*'` indexes every event in the ABI. */
export interface ContractConfig {
  /** Unique label used in logs and as the ABI file's basename under src/abis/. */
  key: string;
  chainId: number;
  address: string;
  abiFile: string;
  /** Block the contract was deployed at. If omitted, resolved once via a binary
   * search on eth_getCode and cached — see chain/deployBlock.ts. */
  deployBlock?: number;
  events: string[] | '*';
  /** Subset of `events` that should trigger a Telegram admin alert. */
  adminEvents: string[];
  largeAmountAlerts: LargeAmountAlert[];
  stateReads: StateRead[];
}
