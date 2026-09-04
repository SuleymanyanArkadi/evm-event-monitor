import type { JsonRpcProvider, Log } from 'ethers';
import { isRangeTooLargeError, withRetry } from './retry.js';

export interface LogFilterBase {
  address: string | string[];
  topics?: (string | string[] | null)[];
}

export interface RangeFetcherOptions {
  /** Chunk size to start at and to grow back towards after shrinking. */
  maxChunkSize: number;
  minChunkSize?: number;
  /** Consecutive successful chunks required before growing the chunk size again. */
  growthThreshold?: number;
}

export interface ChunkResult {
  logs: Log[];
  /** The block the chunk actually reached — equals min(fromBlock + chunkSize - 1, toBlock). */
  toBlock: number;
}

/**
 * Fetches eth_getLogs over a range by walking it in chunks, adapting the chunk
 * size to what the provider will actually serve: halves on a "range too large"
 * response, grows back after a run of successes. Network/rate-limit errors within
 * a chunk go through withRetry (fixed range, backoff); a too-large-range error is a
 * different problem — retrying the same range won't help, so it's handled here by
 * shrinking and reissuing.
 *
 * Exposes both a single-chunk primitive (`fetchChunk`) and a whole-range
 * convenience wrapper (`fetchLogs`) built on it. The sync loop uses `fetchChunk`
 * directly so it can persist progress after every chunk — calling `fetchLogs` on a
 * huge backfill range would hold everything fetched so far in memory and lose it
 * all on a crash before the caller ever gets control back.
 */
export class AdaptiveRangeFetcher {
  private readonly maxChunkSize: number;
  private readonly minChunkSize: number;
  private readonly growthThreshold: number;
  private currentChunkSize: number;
  private consecutiveSuccesses = 0;

  constructor(
    private readonly provider: JsonRpcProvider,
    options: RangeFetcherOptions,
  ) {
    this.maxChunkSize = options.maxChunkSize;
    this.minChunkSize = options.minChunkSize ?? 100;
    this.growthThreshold = options.growthThreshold ?? 5;
    this.currentChunkSize = options.maxChunkSize;
  }

  get chunkSize(): number {
    return this.currentChunkSize;
  }

  /** Fetches one adaptively-sized chunk starting at `fromBlock`, never exceeding
   * `toBlock`. Shrinks and retries the same starting cursor on a range-too-large
   * response; other errors propagate via withRetry's own retry/fatal handling. */
  async fetchChunk(
    filter: LogFilterBase,
    fromBlock: number,
    toBlock: number,
  ): Promise<ChunkResult> {
    for (;;) {
      const end = Math.min(fromBlock + this.currentChunkSize - 1, toBlock);
      try {
        const logs = await withRetry(() =>
          this.provider.getLogs({ ...filter, fromBlock, toBlock: end }),
        );
        this.recordSuccess();
        return { logs, toBlock: end };
      } catch (err) {
        if (isRangeTooLargeError(err) && this.currentChunkSize > this.minChunkSize) {
          this.shrink();
          continue; // retry the same fromBlock with the smaller chunk
        }
        throw err;
      }
    }
  }

  /** Convenience wrapper: walks the whole [fromBlock, toBlock] range via repeated
   * fetchChunk calls and returns every log found. Fine for a bounded one-shot
   * range (LIVE-mode ticks, analysis scripts); the sync loop's BACKFILL path uses
   * fetchChunk directly instead — see the class doc comment. */
  async fetchLogs(filter: LogFilterBase, fromBlock: number, toBlock: number): Promise<Log[]> {
    const results: Log[] = [];
    let cursor = fromBlock;
    while (cursor <= toBlock) {
      const chunk = await this.fetchChunk(filter, cursor, toBlock);
      results.push(...chunk.logs);
      cursor = chunk.toBlock + 1;
    }
    return results;
  }

  private recordSuccess(): void {
    this.consecutiveSuccesses += 1;
    if (
      this.consecutiveSuccesses >= this.growthThreshold &&
      this.currentChunkSize < this.maxChunkSize
    ) {
      this.currentChunkSize = Math.min(this.maxChunkSize, Math.ceil(this.currentChunkSize * 1.5));
      this.consecutiveSuccesses = 0;
    }
  }

  private shrink(): void {
    this.currentChunkSize = Math.max(this.minChunkSize, Math.floor(this.currentChunkSize / 2));
    this.consecutiveSuccesses = 0;
  }
}
