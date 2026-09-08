import { JsonRpcProvider } from 'ethers';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/db/client.js';
import { getCursor, initCursor } from '../../src/db/cursorRepo.js';
import { getProcessedBlock } from '../../src/db/processedBlocksRepo.js';
import type { ChainConfig, ContractConfig } from '../../src/config/types.js';
import { SyncLoop } from '../../src/indexer/syncLoop.js';
import { resetDb } from './helpers/db.js';
import { startAnvil, type AnvilInstance } from './helpers/anvil.js';

const FORK_BLOCK = 21_000_000;
const CHAIN_ID = 1n;
const ANVIL_ACCOUNT_0 = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const ANVIL_ACCOUNT_1 = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

const chainConfig: ChainConfig = {
  chainId: 1,
  name: 'ethereum-fork',
  rpcUrlEnv: 'MAINNET_RPC_URL',
  confirmations: 0,
  backfillBufferBlocks: 5,
  maxBlockRange: 100,
  pollIntervalMs: 1_000,
  snapshotIntervalMs: 60_000,
  multicallAddress: '0xcA11bde05977b3631167028862bE2a173976CA11',
};

const contractConfig: ContractConfig = {
  key: 'tpy-staking',
  chainId: 1,
  address: '0x3eeEe941402D2455926c3230dc2F1626a9E50cdA',
  abiFile: 'TPYStaking.json',
  deployBlock: 16_434_187,
  events: '*',
  adminEvents: [],
  largeAmountAlerts: [],
  stateReads: [],
};

async function mineEmptyBlock(provider: JsonRpcProvider): Promise<void> {
  await provider.send('evm_mine', []);
}

describe('SyncLoop LIVE mode reorg handling (real anvil, snapshot/revert)', () => {
  let anvil: AnvilInstance;
  let provider: JsonRpcProvider;

  beforeAll(async () => {
    anvil = await startAnvil({ port: 8649, forkBlockNumber: FORK_BLOCK });
    provider = new JsonRpcProvider(anvil.rpcUrl, 1, { staticNetwork: true, cacheTimeout: -1 });
    await provider.send('evm_setAutomine', [false]);
  }, 60_000);

  afterAll(async () => {
    await anvil.stop();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDb();
    // Start the cursor right at the fork point so the first tick just needs to
    // catch up the one already-existing block — no real backfill needed here,
    // that's covered by syncLoop.backfill.test.ts. This test is purely about the
    // LIVE-mode hash chain and reorg rollback.
    await initCursor(CHAIN_ID, BigInt(FORK_BLOCK) + 1n);
  });

  it('detects a same-height reorg and rolls back to the common ancestor', async () => {
    const loop = new SyncLoop(chainConfig, [contractConfig], provider);

    // Establish the fork block itself as the known-good LIVE-mode tip.
    const first = await loop.tick();
    expect(first.mode).toBe('live');
    let cursor = await getCursor(CHAIN_ID);
    expect(cursor?.lastBlock).toBe(BigInt(FORK_BLOCK));

    // Mine forkBlock+1, then forkBlock+2 — both processed normally.
    await mineEmptyBlock(provider);
    const tickPlus1 = await loop.tick();
    expect(tickPlus1.hasMoreWork).toBe(false);
    cursor = await getCursor(CHAIN_ID);
    expect(cursor?.lastBlock).toBe(BigInt(FORK_BLOCK) + 1n);
    const plus1Hash = cursor!.lastBlockHash;

    const snapshotId = (await provider.send('evm_snapshot', [])) as string;

    await mineEmptyBlock(provider);
    const tickPlus2Original = await loop.tick();
    expect(tickPlus2Original.hasMoreWork).toBe(false);
    cursor = await getCursor(CHAIN_ID);
    expect(cursor?.lastBlock).toBe(BigInt(FORK_BLOCK) + 2n);
    const plus2OriginalHash = cursor!.lastBlockHash;

    const originalProcessedBlock = await getProcessedBlock(CHAIN_ID, BigInt(FORK_BLOCK) + 2n);
    expect(originalProcessedBlock?.blockHash).toBe(plus2OriginalHash);

    // Revert to right after forkBlock+1, then mine a *different* forkBlock+2 by
    // including a real transaction — guarantees a different block hash than the
    // one just recorded, i.e. a genuine reorg at the same height.
    await provider.send('evm_revert', [snapshotId]);
    await provider.send('eth_sendTransaction', [
      { from: ANVIL_ACCOUNT_0, to: ANVIL_ACCOUNT_1, value: '0x1' },
    ]);
    await mineEmptyBlock(provider);

    const canonicalPlus2 = await provider.getBlock(FORK_BLOCK + 2);
    expect(canonicalPlus2!.hash).not.toBe(plus2OriginalHash);

    // Next tick: head hasn't advanced past what we'd already processed, so this
    // exercises the "quietly replaced tip" re-check, not the normal new-block path.
    const reorgTick = await loop.tick();
    expect(reorgTick.mode).toBe('live');
    expect(reorgTick.hasMoreWork).toBe(true); // rollback happened; more to do next tick

    cursor = await getCursor(CHAIN_ID);
    expect(cursor?.lastBlock).toBe(BigInt(FORK_BLOCK) + 1n);
    expect(cursor?.lastBlockHash).toBe(plus1Hash);

    const staleProcessedBlock = await getProcessedBlock(CHAIN_ID, BigInt(FORK_BLOCK) + 2n);
    expect(staleProcessedBlock).toBeNull();

    // Following tick reprocesses the *new* forkBlock+2 normally.
    const recoveryTick = await loop.tick();
    expect(recoveryTick.hasMoreWork).toBe(false);

    cursor = await getCursor(CHAIN_ID);
    expect(cursor?.lastBlock).toBe(BigInt(FORK_BLOCK) + 2n);
    expect(cursor?.lastBlockHash).toBe(canonicalPlus2!.hash);
    expect(cursor?.lastBlockHash).not.toBe(plus2OriginalHash);

    const newProcessedBlock = await getProcessedBlock(CHAIN_ID, BigInt(FORK_BLOCK) + 2n);
    expect(newProcessedBlock?.blockHash).toBe(canonicalPlus2!.hash);
    expect(newProcessedBlock?.parentHash).toBe(plus1Hash);
  }, 30_000);
});
