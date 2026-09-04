import { JsonRpcProvider } from 'ethers';
import { env, requireEnv } from '../config/env.js';
import type { ChainConfig } from '../config/types.js';

const cache = new Map<number, JsonRpcProvider>();

/**
 * One cached provider per chain. `staticNetwork` skips ethers' per-call
 * "confirm the network hasn't changed" round trip — safe here because chainId
 * comes from config, not autodetection. Concurrent calls issued in the same tick
 * (e.g. per-unique-block timestamp fetches) are coalesced into one JSON-RPC batch
 * by ethers' default JsonRpcProvider behavior. `cacheTimeout: -1` disables
 * ethers' ~250ms result cache for calls like getBlockNumber() — harmless at
 * mainnet block times, but the sync loop's BACKFILL catch-up path can call
 * tick() back-to-back with no delay, and finality math should always see a
 * fresh head rather than one that's momentarily up to 250ms stale.
 */
export function getProvider(chain: ChainConfig): JsonRpcProvider {
  const cached = cache.get(chain.chainId);
  if (cached) return cached;

  requireEnv([chain.rpcUrlEnv]);
  const rpcUrl = env[chain.rpcUrlEnv] as string;
  const provider = new JsonRpcProvider(rpcUrl, chain.chainId, {
    staticNetwork: true,
    cacheTimeout: -1,
  });
  cache.set(chain.chainId, provider);
  return provider;
}
