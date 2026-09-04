import { JsonRpcProvider } from 'ethers';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/db/client.js';
import { getLatestSnapshot } from '../../src/db/snapshotsRepo.js';
import type { ChainConfig, ContractConfig } from '../../src/config/types.js';
import { SnapshotLoop } from '../../src/snapshot/snapshotLoop.js';
import { resetDb } from './helpers/db.js';
import { startAnvil, type AnvilInstance } from './helpers/anvil.js';

const FORK_BLOCK = 21_000_000;
const CHAIN_ID = 1n;
const STAKING_ADDRESS = '0x3eeEe941402D2455926c3230dc2F1626a9E50cdA';

const chainConfig: ChainConfig = {
  chainId: 1,
  name: 'ethereum-fork',
  rpcUrlEnv: 'MAINNET_RPC_URL',
  confirmations: 12,
  backfillBufferBlocks: 100,
  maxBlockRange: 5_000,
  pollIntervalMs: 12_000,
  snapshotIntervalMs: 60_000,
  multicallAddress: '0xcA11bde05977b3631167028862bE2a173976CA11',
};

const stakingWithReads: ContractConfig = {
  key: 'tpy-staking',
  chainId: 1,
  address: STAKING_ADDRESS,
  abiFile: 'TPYStaking.json',
  deployBlock: 16_434_187,
  events: '*',
  adminEvents: [],
  largeAmountAlerts: [],
  stateReads: [
    { label: 'totalStakes', function: 'totalStakes' },
    { label: 'pool0', function: 'poolInfo', args: [0] },
    { label: 'pool8DoesNotExist', function: 'poolInfo', args: [8] }, // deliberately reverts
  ],
};

const tokenWithNoReads: ContractConfig = {
  key: 'tpy-token',
  chainId: 1,
  address: '0x968Cbe62c830A0Ccf4381614662398505657A2A9',
  abiFile: 'ERC20.json',
  deployBlock: 14_217_618,
  events: ['Transfer'],
  adminEvents: [],
  largeAmountAlerts: [],
  stateReads: [], // nothing to snapshot for this one
};

describe('SnapshotLoop (real anvil fork, real TPYStaking state)', () => {
  let anvil: AnvilInstance;
  let provider: JsonRpcProvider;

  beforeAll(async () => {
    anvil = await startAnvil({ port: 8653, forkBlockNumber: FORK_BLOCK });
    provider = new JsonRpcProvider(anvil.rpcUrl, 1, { staticNetwork: true, cacheTimeout: -1 });
  }, 30_000);

  afterAll(async () => {
    await anvil.stop();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDb();
  });

  it('reads real contract state via multicall and records it at the exact block it came from', async () => {
    const loop = new SnapshotLoop(chainConfig, [stakingWithReads, tokenWithNoReads], provider);

    await loop.tick();

    const snapshot = await getLatestSnapshot(CHAIN_ID, STAKING_ADDRESS);
    expect(snapshot).not.toBeNull();
    expect(snapshot!.blockNumber).toBe(BigInt(FORK_BLOCK));
    expect(snapshot!.blockTimestamp).toBeInstanceOf(Date);

    const data = snapshot!.data as {
      totalStakes: string;
      pool0: { isPaused: boolean; lockPeriod: string; apy: string; totalStakes: string };
      pool8DoesNotExist: { error: string };
    };

    // totalStakes() returns a single uint256 -> a plain decimal string, never a
    // JS number (would lose precision for large real totals).
    expect(typeof data.totalStakes).toBe('string');
    expect(BigInt(data.totalStakes)).toBeGreaterThan(0n);

    // poolInfo(0) returns a named struct -> a keyed object with its own decimal
    // strings for the uint256 fields (not a JS boolean/number mix-up).
    expect(typeof data.pool0.isPaused).toBe('boolean');
    expect(typeof data.pool0.apy).toBe('string');
    expect(BigInt(data.pool0.apy)).toBeGreaterThan(0n);

    // A reverting call (pool 8 doesn't exist) doesn't take the whole batch down —
    // it just comes back tagged as an error for that one label.
    expect(data.pool8DoesNotExist).toHaveProperty('error');

    // The contract with no stateReads configured gets no snapshot row at all.
    const tokenSnapshot = await getLatestSnapshot(
      CHAIN_ID,
      '0x968Cbe62c830A0Ccf4381614662398505657A2A9',
    );
    expect(tokenSnapshot).toBeNull();
  }, 30_000);
});
