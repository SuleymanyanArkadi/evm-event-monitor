import { JsonRpcProvider } from 'ethers';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/db/client.js';
import { getCursor, saveCursor } from '../../src/db/cursorRepo.js';
import type { ChainConfig, ContractConfig } from '../../src/config/types.js';
import { SyncLoop } from '../../src/indexer/syncLoop.js';
import { resetDb } from './helpers/db.js';
import { startAnvil, type AnvilInstance } from './helpers/anvil.js';

// Forked just past a real, known Unstake event on mainnet TPYStaking (block
// 16461495 — see PLAN.md/config comments), so backfill has real history to find.
const FORK_BLOCK = 16_480_000;
const DEPLOY_BLOCK = 16_434_187;
const CHAIN_ID = 1n;

const chainConfig: ChainConfig = {
  chainId: 1,
  name: 'ethereum-fork',
  rpcUrlEnv: 'MAINNET_RPC_URL',
  confirmations: 12,
  backfillBufferBlocks: 100,
  maxBlockRange: 2_000, // small on purpose: forces multiple ticks over this range
  pollIntervalMs: 1_000,
  snapshotIntervalMs: 60_000,
  multicallAddress: '0xcA11bde05977b3631167028862bE2a173976CA11',
};

const contractConfig: ContractConfig = {
  key: 'tpy-staking',
  chainId: 1,
  address: '0x3eeEe941402D2455926c3230dc2F1626a9E50cdA',
  abiFile: 'TPYStaking.json',
  deployBlock: DEPLOY_BLOCK,
  events: '*',
  adminEvents: [],
  largeAmountAlerts: [],
  stateReads: [],
};

describe('SyncLoop backfill (real anvil fork, real TPYStaking history)', () => {
  let anvil: AnvilInstance;
  let provider: JsonRpcProvider;

  beforeAll(async () => {
    anvil = await startAnvil({ port: 8645, forkBlockNumber: FORK_BLOCK });
    provider = new JsonRpcProvider(anvil.rpcUrl, 1, { staticNetwork: true, cacheTimeout: -1 });
  }, 30_000);

  afterAll(async () => {
    await anvil.stop();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDb();
  });

  it('backfills every real historical event up to the fork block in multiple chunks', async () => {
    const loop = new SyncLoop(chainConfig, [contractConfig], provider);

    let ticks = 0;
    for (;;) {
      const result = await loop.tick();
      ticks += 1;
      expect(result.mode).toBe('backfill');
      if (!result.hasMoreWork) break;
      if (ticks > 100) throw new Error('too many ticks — something is stuck');
    }

    // maxBlockRange=2000 over a ~46,000 block range must take multiple chunks.
    expect(ticks).toBeGreaterThan(5);

    const events = await prisma.event.findMany({ where: { chainId: CHAIN_ID } });
    expect(events.length).toBeGreaterThan(0);

    // A specific, known-real Unstake event: user 0xb5a386..., pool 0, amount
    // 5000000000 raw, tx 0x9b952baba...4ae01, mined at block 16461495 —
    // verified by hand against mainnet during development.
    const known = events.find(
      (e) => e.eventName === 'Unstake' && e.blockNumber === 16_461_495n && e.logIndex === 313,
    );
    expect(known).toBeDefined();
    expect(known!.txHash).toBe(
      '0x9b952bababd37339bc53d25ea784b4b12f844635d5f9fd0f605154efcf24ae01',
    );
    const args = known!.args as { user: string; pid: string; amount: string };
    expect(args.user.toLowerCase()).toBe('0xb5a386058a085b43e8b0a19ed5a3068a3fc0685a');
    expect(args.pid).toBe('0');
    expect(args.amount).toBe('5000000000');
    expect(known!.blockTimestamp).toBeInstanceOf(Date);

    const cursor = await getCursor(CHAIN_ID);
    expect(cursor?.lastBlock).toBe(BigInt(FORK_BLOCK) - BigInt(chainConfig.confirmations));
  }, 60_000);

  it('is idempotent: resuming from an earlier cursor never creates duplicate events', async () => {
    const loop = new SyncLoop(chainConfig, [contractConfig], provider);

    const runToCompletion = async () => {
      for (;;) {
        const result = await loop.tick();
        if (!result.hasMoreWork) return;
      }
    };

    await runToCompletion();
    const firstPassCount = await prisma.event.count({ where: { chainId: CHAIN_ID } });
    expect(firstPassCount).toBeGreaterThan(0);

    // Simulate "the process restarted and resumed from an earlier point" by
    // rewinding the cursor without touching already-inserted events.
    await saveCursor(CHAIN_ID, {
      lastBlock: BigInt(DEPLOY_BLOCK) + 100n,
      lastBlockHash: null,
      caughtUp: false,
    });

    await runToCompletion();
    const secondPassCount = await prisma.event.count({ where: { chainId: CHAIN_ID } });

    expect(secondPassCount).toBe(firstPassCount);
  }, 90_000);
});
