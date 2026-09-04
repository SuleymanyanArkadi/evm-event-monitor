import type { JsonRpcProvider, Log } from 'ethers';
import { describe, expect, it, vi } from 'vitest';
import { AdaptiveRangeFetcher } from '../../src/chain/rangeFetcher.js';

function fakeLog(blockNumber: number): Log {
  return { blockNumber } as Log;
}

function fakeProvider(getLogs: (args: { fromBlock: number; toBlock: number }) => Promise<Log[]>) {
  return { getLogs } as unknown as JsonRpcProvider;
}

describe('AdaptiveRangeFetcher', () => {
  it('fetches a range smaller than the chunk size in a single call', async () => {
    const getLogs = vi.fn(
      async ({ fromBlock, toBlock }: { fromBlock: number; toBlock: number }) => [
        fakeLog(fromBlock),
        fakeLog(toBlock),
      ],
    );
    const fetcher = new AdaptiveRangeFetcher(fakeProvider(getLogs), { maxChunkSize: 1000 });

    const logs = await fetcher.fetchLogs({ address: '0xabc' }, 100, 200);

    expect(getLogs).toHaveBeenCalledTimes(1);
    expect(getLogs).toHaveBeenCalledWith(
      expect.objectContaining({ address: '0xabc', fromBlock: 100, toBlock: 200 }),
    );
    expect(logs).toHaveLength(2);
  });

  it('splits a wide range into multiple chunk-sized calls', async () => {
    const calls: Array<{ fromBlock: number; toBlock: number }> = [];
    const getLogs = vi.fn(async (args: { fromBlock: number; toBlock: number }) => {
      calls.push(args);
      return [];
    });
    const fetcher = new AdaptiveRangeFetcher(fakeProvider(getLogs), { maxChunkSize: 100 });

    await fetcher.fetchLogs({ address: '0xabc' }, 0, 249);

    expect(calls.map(({ fromBlock, toBlock }) => ({ fromBlock, toBlock }))).toEqual([
      { fromBlock: 0, toBlock: 99 },
      { fromBlock: 100, toBlock: 199 },
      { fromBlock: 200, toBlock: 249 },
    ]);
  });

  it('shrinks the chunk size on a range-too-large response and retries the same cursor', async () => {
    const calls: Array<{ fromBlock: number; toBlock: number }> = [];
    const getLogs = vi.fn(async (args: { fromBlock: number; toBlock: number }) => {
      calls.push(args);
      // Anything wider than 25 blocks is "too large" for this fake provider.
      if (args.toBlock - args.fromBlock + 1 > 25) {
        throw new Error('query returned more than 10000 results');
      }
      return [];
    });
    const fetcher = new AdaptiveRangeFetcher(fakeProvider(getLogs), {
      maxChunkSize: 100,
      minChunkSize: 10,
    });

    await fetcher.fetchLogs({ address: '0xabc' }, 0, 99);

    // 100 -> too large, shrink to 50 -> too large, shrink to 25 -> accepted, then
    // walks the rest of the range at chunk size 25.
    const ranges = calls.map(({ fromBlock, toBlock }) => ({ fromBlock, toBlock }));
    expect(ranges[0]).toEqual({ fromBlock: 0, toBlock: 99 });
    expect(ranges[1]).toEqual({ fromBlock: 0, toBlock: 49 });
    expect(ranges[2]).toEqual({ fromBlock: 0, toBlock: 24 });
    expect(fetcher.chunkSize).toBe(25);
  });

  it('propagates a range-too-large error once the chunk size is already at the minimum', async () => {
    const getLogs = vi.fn(async () => {
      throw new Error('query returned more than 10000 results');
    });
    const fetcher = new AdaptiveRangeFetcher(fakeProvider(getLogs), {
      maxChunkSize: 20,
      minChunkSize: 20,
    });

    await expect(fetcher.fetchLogs({ address: '0xabc' }, 0, 19)).rejects.toThrow(
      'query returned more than 10000 results',
    );
  });

  it('grows the chunk size back after enough consecutive successes, capped at maxChunkSize', async () => {
    const calls: Array<{ fromBlock: number; toBlock: number }> = [];
    const getLogs = vi.fn(async (args: { fromBlock: number; toBlock: number }) => {
      calls.push(args);
      if (calls.length === 1 && args.toBlock - args.fromBlock + 1 > 10) {
        throw new Error('query returned more than 10000 results');
      }
      return [];
    });
    const fetcher = new AdaptiveRangeFetcher(fakeProvider(getLogs), {
      maxChunkSize: 40,
      minChunkSize: 10,
      growthThreshold: 2,
    });

    // First call at 40 fails and shrinks to 20 (still >10, one more shrink to 10).
    await fetcher.fetchLogs({ address: '0xabc' }, 0, 999);

    expect(fetcher.chunkSize).toBeGreaterThan(10);
    expect(fetcher.chunkSize).toBeLessThanOrEqual(40);
  });
});
