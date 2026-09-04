import { describe, expect, it, vi } from 'vitest';
import { findCommonAncestor, type AncestorLookup } from '../../src/indexer/reorg.js';

function lookupFrom(canonical: Map<bigint, string>, stored: Map<bigint, string>): AncestorLookup {
  return {
    getStoredHash: vi.fn(async (n: bigint) => stored.get(n) ?? null),
    getCanonicalHash: vi.fn(async (n: bigint) => canonical.get(n) ?? null),
  };
}

describe('findCommonAncestor', () => {
  it('returns fromBlock immediately when the tip already matches', async () => {
    const canonical = new Map([[10n, '0xa']]);
    const stored = new Map([[10n, '0xa']]);
    const lookup = lookupFrom(canonical, stored);

    const ancestor = await findCommonAncestor(lookup, 10n);

    expect(ancestor).toBe(10n);
    expect(lookup.getStoredHash).toHaveBeenCalledTimes(1);
  });

  it('walks back two blocks when the tip and one predecessor were reorged', async () => {
    // Chain reorged blocks 9 and 10; block 8 is still the common ancestor.
    const canonical = new Map([
      [10n, '0xnew10'],
      [9n, '0xnew9'],
      [8n, '0x8'],
    ]);
    const stored = new Map([
      [10n, '0xold10'],
      [9n, '0xold9'],
      [8n, '0x8'],
    ]);
    const lookup = lookupFrom(canonical, stored);

    const ancestor = await findCommonAncestor(lookup, 10n);

    expect(ancestor).toBe(8n);
    expect(lookup.getStoredHash).toHaveBeenCalledTimes(3);
  });

  it('stops at the edge of the tracked window when stored hash is missing (pruned)', async () => {
    const canonical = new Map([
      [10n, '0xnew10'],
      [9n, '0xnew9'],
    ]);
    // Nothing stored for block 9 or below — pruned out of the LIVE-mode window.
    const stored = new Map([[10n, '0xold10']]);
    const lookup = lookupFrom(canonical, stored);

    const ancestor = await findCommonAncestor(lookup, 10n);

    expect(ancestor).toBe(9n);
  });

  it('walks all the way down to 0 if nothing ever matches', async () => {
    const canonical = new Map([
      [2n, '0xc2'],
      [1n, '0xc1'],
    ]);
    const stored = new Map([
      [2n, '0xs2'],
      [1n, '0xs1'],
    ]);
    const lookup = lookupFrom(canonical, stored);

    const ancestor = await findCommonAncestor(lookup, 2n);

    expect(ancestor).toBe(0n);
  });
});
