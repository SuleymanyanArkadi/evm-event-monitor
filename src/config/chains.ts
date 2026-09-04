import type { ChainConfig } from './types.js';

/** Deployed at the same address on nearly every EVM chain, mainnet and Arbitrum One
 * included: https://github.com/mds1/multicall3 */
export const MULTICALL3_ADDRESS = '0xcA11bde05977b3631167028862bE2a173976CA11';

export const chains: ChainConfig[] = [
  {
    chainId: 1,
    name: 'ethereum',
    rpcUrlEnv: 'MAINNET_RPC_URL',
    confirmations: 12,
    backfillBufferBlocks: 100,
    maxBlockRange: 5_000,
    pollIntervalMs: 12_000,
    snapshotIntervalMs: 60_000,
    multicallAddress: MULTICALL3_ADDRESS,
  },
  // Arbitrum One goes here once TPYStaking's address on that chain is confirmed —
  // same shape, different chainId/rpcUrlEnv/confirmations. Nothing else in the
  // codebase changes; see PLAN.md ("Multichain").
  //
  // {
  //   chainId: 42161,
  //   name: 'arbitrum',
  //   rpcUrlEnv: 'ARBITRUM_RPC_URL',
  //   confirmations: 60,
  //   backfillBufferBlocks: 500,
  //   maxBlockRange: 10_000,
  //   pollIntervalMs: 3_000,
  //   snapshotIntervalMs: 60_000,
  //   multicallAddress: MULTICALL3_ADDRESS,
  // },
];
