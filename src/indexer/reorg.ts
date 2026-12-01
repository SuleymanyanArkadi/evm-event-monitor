export interface AncestorLookup {
  /** Hash this indexer has on file for `blockNumber`, or null if it has none
   * (never tracked, or pruned out of the LIVE-mode window). */
  getStoredHash(blockNumber: bigint): Promise<string | null>;
  /** The chain's current canonical hash at `blockNumber`. */
  getCanonicalHash(blockNumber: bigint): Promise<string | null>;
}

/**
 * Walks backwards from `fromBlock` until the stored hash matches the canonical
 * chain's hash at that height, and returns that block number. This is the classic
 * reorg-recovery walk-back: an ordinary reorg only rewrites the last few blocks, so
 * this usually terminates in one or two steps.
 *
 * If it walks past the edge of what's tracked (stored hash is null — pruned out of
 * the confirmations+buffer window, or never LIVE-tracked), it stops and trusts that
 * height: a reorg deeper than the configured window is outside what this indexer
 * defends against (see docs/architecture.md; mainnet reorgs deeper than `confirmations` don't
 * happen in practice).
 */
export async function findCommonAncestor(
  lookup: AncestorLookup,
  fromBlock: bigint,
): Promise<bigint> {
  let candidate = fromBlock;

  while (candidate > 0n) {
    const [stored, canonical] = await Promise.all([
      lookup.getStoredHash(candidate),
      lookup.getCanonicalHash(candidate),
    ]);

    if (stored === null) return candidate;
    if (canonical !== null && stored === canonical) return candidate;

    candidate -= 1n;
  }

  return 0n;
}
