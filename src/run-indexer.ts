import { getProvider } from './chain/providerFactory.js';
import { logger } from './common/logger.js';
import { chains, getContractsForChain } from './config/index.js';
import { requireEnv } from './config/env.js';
import { SyncLoop } from './indexer/syncLoop.js';

requireEnv(['DATABASE_URL']);

/** Runs one chain's sync loop forever: back-to-back ticks while there's backfill
 * work to catch up on, then a poll-interval-paced tick once caught up. Each
 * chain's loop is fully independent — one chain's error doesn't stop another's. */
async function runChain(chain: (typeof chains)[number]): Promise<void> {
  const contracts = getContractsForChain(chain.chainId);
  if (contracts.length === 0) {
    logger.warn({ chainId: chain.chainId }, 'no contracts configured for this chain, skipping');
    return;
  }

  const provider = getProvider(chain);
  const loop = new SyncLoop(chain, contracts, provider);
  const log = logger.child({ chainId: chain.chainId, chain: chain.name });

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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

await Promise.all(chains.map((chain) => runChain(chain)));
