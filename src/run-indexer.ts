import type { JsonRpcProvider } from 'ethers';
import { getProvider } from './chain/providerFactory.js';
import { logger } from './common/logger.js';
import { chains, getContractsForChain } from './config/index.js';
import { requireEnv } from './config/env.js';
import type { ChainConfig, ContractConfig } from './config/types.js';
import { SyncLoop } from './indexer/syncLoop.js';
import { SnapshotLoop } from './snapshot/snapshotLoop.js';

requireEnv(['DATABASE_URL']);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Runs one chain's sync loop forever: back-to-back ticks while there's backfill
 * work to catch up on, then a poll-interval-paced tick once caught up. Each
 * chain's loop is fully independent — one chain's error doesn't stop another's. */
async function runSyncLoop(
  chain: ChainConfig,
  contracts: ContractConfig[],
  provider: JsonRpcProvider,
): Promise<void> {
  const loop = new SyncLoop(chain, contracts, provider);
  const log = logger.child({ chainId: chain.chainId, chain: chain.name, loop: 'sync' });

  log.info({ contracts: contracts.map((c) => c.key) }, 'starting sync loop');

  for (;;) {
    try {
      const result = await loop.tick();
      if (!result.hasMoreWork) {
        await sleep(chain.pollIntervalMs);
      }
    } catch (err) {
      log.error(err, 'sync tick failed, retrying after poll interval');
      await sleep(chain.pollIntervalMs);
    }
  }
}

/** Runs one chain's snapshot loop forever, entirely independent of the sync
 * loop's pacing/errors — a snapshot failure or a slow backfill shouldn't affect
 * the other. */
async function runSnapshotLoop(
  chain: ChainConfig,
  contracts: ContractConfig[],
  provider: JsonRpcProvider,
): Promise<void> {
  if (contracts.every((c) => c.stateReads.length === 0)) return; // nothing to snapshot on this chain

  const loop = new SnapshotLoop(chain, contracts, provider);
  const log = logger.child({ chainId: chain.chainId, chain: chain.name, loop: 'snapshot' });

  for (;;) {
    try {
      await loop.tick();
    } catch (err) {
      log.error(err, 'snapshot tick failed');
    }
    await sleep(chain.snapshotIntervalMs);
  }
}

async function runChain(chain: ChainConfig): Promise<void> {
  const contracts = getContractsForChain(chain.chainId);
  if (contracts.length === 0) {
    logger.warn({ chainId: chain.chainId }, 'no contracts configured for this chain, skipping');
    return;
  }

  const provider = getProvider(chain);
  await Promise.all([
    runSyncLoop(chain, contracts, provider),
    runSnapshotLoop(chain, contracts, provider),
  ]);
}

await Promise.all(chains.map((chain) => runChain(chain)));
