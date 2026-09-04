import type { ContractConfig } from './types.js';

/**
 * TPYStaking is a shipped example, not a hardcoded assumption — every field here is
 * config, and the indexer/API/bot code never references this contract by name.
 * Adding a contract (this one on a second chain, or an unrelated one) is a diff to
 * this array, not a code change.
 *
 * TPYStaking uses OpenZeppelin AccessControl, not Ownable — there's no single
 * "owner" to watch. RoleGranted/RoleRevoked/RoleAdminChanged on DEFAULT_ADMIN_ROLE
 * are this contract's equivalent of an ownership change, so those are the events
 * flagged as "admin" here instead.
 */
const tpyStaking: ContractConfig = {
  key: 'tpy-staking',
  chainId: 1,
  address: '0x3eeEe941402D2455926c3230dc2F1626a9E50cdA',
  abiFile: 'TPYStaking.json',
  deployBlock: 16_434_187, // tx 0xe6b25b1c...42f2f, 2023-01-18 — from Etherscan
  events: '*',
  adminEvents: ['RoleGranted', 'RoleRevoked', 'RoleAdminChanged', 'PausePool', 'NewTreasury'],
  largeAmountAlerts: [
    {
      event: 'Unstake',
      argName: 'amount',
      // 95th percentile of every historical Unstake amount (2,116 events, deploy
      // block 16434187 through block 24310753), computed with
      // scripts/compute-withdraw-threshold.ts. Re-run it and update this value
      // whenever "large" should mean something different.
      thresholdRaw: '12815459641543', // ~128,154.6 TPY at 8 decimals
      decimals: 8,
      label: 'TPY',
    },
  ],
  stateReads: [
    { label: 'totalStakes', function: 'totalStakes' },
    { label: 'referrerReward', function: 'referrerReward' },
    { label: 'tpyToken', function: 'tpy' },
    // Pools 0-7 exist on mainnet today (poolInfo(8) reverts); pool ids are not
    // enumerable on-chain (no pool-count getter), so this list is a snapshot of
    // reality at config time, same as the deployBlock above — update it if a new
    // pool is added via addPool().
    ...Array.from({ length: 8 }, (_, pid) => ({
      label: `pool${pid}`,
      function: 'poolInfo',
      args: [pid],
    })),
  ],
};

/**
 * The TPY token itself — a second contract on the same chain, illustrating that
 * config drives *which* contracts are indexed, not just which chains. Only
 * `Transfer` is indexed (not `Approval`) to keep the example's backfill volume
 * reasonable; add 'Approval' to `events` (or switch to '*') to index everything.
 */
const tpyToken: ContractConfig = {
  key: 'tpy-token',
  chainId: 1,
  address: '0x968Cbe62c830A0Ccf4381614662398505657A2A9',
  abiFile: 'ERC20.json',
  deployBlock: 14_217_618, // tx 0xd515fee7...999e976, 2022-02-17 — from Etherscan
  events: ['Transfer'],
  adminEvents: [],
  largeAmountAlerts: [],
  stateReads: [],
};

export const contracts: ContractConfig[] = [tpyStaking, tpyToken];
