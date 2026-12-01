import type { JsonRpcProvider } from 'ethers';
import { resolveDeployBlock } from '../chain/deployBlock.js';
import { AdaptiveRangeFetcher } from '../chain/rangeFetcher.js';
import { withRetry } from '../chain/retry.js';
import { childLogger } from '../common/logger.js';
import type { ChainConfig, ContractConfig } from '../config/types.js';
import { prisma } from '../db/client.js';
import { getCursor, initCursor, saveCursor, type CursorState } from '../db/cursorRepo.js';
import { deleteEventsAbove, insertEvents } from '../db/eventsRepo.js';
import {
  deleteBlocksAbove,
  getProcessedBlock,
  insertProcessedBlocks,
  pruneBlocksBelow,
} from '../db/processedBlocksRepo.js';
import { deleteSnapshotsAbove } from '../db/snapshotsRepo.js';
import {
  buildContractRuntimes,
  decodeLogs,
  fetchBlockTimestamps,
  type ContractRuntime,
} from './decode.js';
import { findCommonAncestor, type AncestorLookup } from './reorg.js';

export interface TickResult {
  mode: 'backfill' | 'live';
  hasMoreWork: boolean;
  eventsInserted: number;
}

/**
 * One instance per configured chain (see run-indexer.ts), each with its own
 * cursor and mode. `tick()` does exactly one unit of work — one BACKFILL chunk, or
 * one LIVE-mode catch-up-to-head step — and persists it before returning, so a
 * crash between ticks loses at most the in-flight chunk, never more. See
 * docs/architecture.md's "BACKFILL and LIVE modes" for the BACKFILL/LIVE design.
 */
export class SyncLoop {
  private readonly rangeFetcher: AdaptiveRangeFetcher;
  private readonly runtimes: Map<string, ContractRuntime>;
  private readonly addresses: string[];
  private readonly log: ReturnType<typeof childLogger>;
  private startBlock: bigint | null = null;

  constructor(
    private readonly chain: ChainConfig,
    private readonly contracts: ContractConfig[],
    private readonly provider: JsonRpcProvider,
  ) {
    this.rangeFetcher = new AdaptiveRangeFetcher(provider, { maxChunkSize: chain.maxBlockRange });
    this.runtimes = buildContractRuntimes(contracts);
    this.addresses = contracts.map((c) => c.address);
    this.log = childLogger({ module: 'syncLoop', chainId: chain.chainId });
  }

  private async getStartBlock(): Promise<bigint> {
    if (this.startBlock !== null) return this.startBlock;
    const deployBlocks = await Promise.all(
      this.contracts.map((c) => resolveDeployBlock(this.provider, c)),
    );
    this.startBlock = deployBlocks.reduce((min, b) => (b < min ? b : min));
    return this.startBlock;
  }

  async tick(): Promise<TickResult> {
    const chainId = BigInt(this.chain.chainId);
    const startBlock = await this.getStartBlock();
    const cursor = (await getCursor(chainId)) ?? (await initCursor(chainId, startBlock));

    const head = BigInt(await this.provider.getBlockNumber());
    const finalTarget = head - BigInt(this.chain.confirmations);
    const liveThreshold =
      BigInt(this.chain.confirmations) + BigInt(this.chain.backfillBufferBlocks);
    const caughtUp = head - cursor.lastBlock <= liveThreshold;

    if (cursor.lastBlock >= finalTarget) {
      // No newly confirmed block since last tick — but if we're caught up, still
      // worth confirming our tip hasn't been quietly replaced by a same-height
      // reorg (one that wouldn't otherwise surface until the *next* block arrives
      // and its parentHash fails to match).
      if (caughtUp && cursor.lastBlockHash) {
        const canonicalTip = await withRetry(() =>
          this.provider.getBlock(Number(cursor.lastBlock)),
        );
        if (canonicalTip && canonicalTip.hash !== cursor.lastBlockHash) {
          await this.rollbackToAncestor(chainId, cursor.lastBlock);
          return { mode: 'live', hasMoreWork: true, eventsInserted: 0 };
        }
      }
      if (cursor.caughtUp !== caughtUp) {
        await saveCursor(chainId, { ...cursor, caughtUp });
      }
      return { mode: caughtUp ? 'live' : 'backfill', hasMoreWork: false, eventsInserted: 0 };
    }

    return caughtUp
      ? this.liveStep(chainId, cursor, finalTarget)
      : this.backfillStep(chainId, cursor, finalTarget);
  }

  private async backfillStep(
    chainId: bigint,
    cursor: CursorState,
    finalTarget: bigint,
  ): Promise<TickResult> {
    const from = cursor.lastBlock + 1n;
    const chunk = await this.rangeFetcher.fetchChunk(
      { address: this.addresses },
      Number(from),
      Number(finalTarget),
    );
    const to = BigInt(chunk.toBlock);

    const timestamps = await fetchBlockTimestamps(this.provider, chunk.logs);
    const rows = decodeLogs(chunk.logs, this.runtimes, chainId, timestamps);

    await prisma.$transaction(async (tx) => {
      await insertEvents(rows, tx);
      await saveCursor(chainId, { lastBlock: to, lastBlockHash: null, caughtUp: false }, tx);
    });

    this.log.info(
      {
        from: from.toString(),
        to: to.toString(),
        events: rows.length,
        chunkSize: this.rangeFetcher.chunkSize,
      },
      'backfill chunk processed',
    );

    return { mode: 'backfill', hasMoreWork: to < finalTarget, eventsInserted: rows.length };
  }

  private async liveStep(
    chainId: bigint,
    cursor: CursorState,
    finalTarget: bigint,
  ): Promise<TickResult> {
    const from = cursor.lastBlock + 1n;
    const to = finalTarget;

    const blockNumbers: bigint[] = [];
    for (let n = from; n <= to; n++) blockNumbers.push(n);

    const blocks = await Promise.all(
      blockNumbers.map((n) => withRetry(() => this.provider.getBlock(Number(n)))),
    );
    for (const b of blocks) {
      if (!b)
        throw new Error(
          `provider returned no block for a supposedly-confirmed height on chain ${this.chain.chainId}`,
        );
    }
    const headers = blocks as NonNullable<(typeof blocks)[number]>[];

    const reorgedAncestor = await this.checkContinuity(chainId, cursor, headers);
    if (reorgedAncestor !== null) {
      return { mode: 'live', hasMoreWork: true, eventsInserted: 0 };
    }

    // Routed through the adaptive fetcher, not a raw provider.getLogs — LIVE-mode
    // ranges are normally tiny (bounded by confirmations+buffer), but some
    // providers reject even a few-thousand-block range on their free tier, and a
    // large backfillBufferBlocks config (e.g. a chain with slower finality)
    // could make this range wide enough to hit that limit.
    const logs = await this.rangeFetcher.fetchLogs(
      { address: this.addresses },
      Number(from),
      Number(to),
    );
    const timestamps = new Map(headers.map((b) => [b.number, new Date(b.timestamp * 1000)]));
    const rows = decodeLogs(logs, this.runtimes, chainId, timestamps);
    const lastHeader = headers[headers.length - 1]!;

    await prisma.$transaction(async (tx) => {
      await insertEvents(rows, tx);
      await insertProcessedBlocks(
        chainId,
        headers.map((b) => ({
          blockNumber: BigInt(b.number),
          blockHash: b.hash!,
          parentHash: b.parentHash,
        })),
        tx,
      );
      await saveCursor(
        chainId,
        { lastBlock: BigInt(lastHeader.number), lastBlockHash: lastHeader.hash!, caughtUp: true },
        tx,
      );
    });

    const pruneBelow =
      to - BigInt(this.chain.confirmations) - BigInt(this.chain.backfillBufferBlocks);
    if (pruneBelow > 0n) {
      await pruneBlocksBelow(chainId, pruneBelow);
    }

    this.log.info(
      { from: from.toString(), to: to.toString(), events: rows.length },
      'live blocks processed',
    );

    return { mode: 'live', hasMoreWork: false, eventsInserted: rows.length };
  }

  /** Verifies the new headers chain onto what's already stored, and internally
   * onto each other. Returns the rollback ancestor if a reorg was found and
   * handled (caller should stop and let the next tick reprocess from there), or
   * null if everything lines up. */
  private async checkContinuity(
    chainId: bigint,
    cursor: CursorState,
    headers: { number: number; hash: string | null; parentHash: string }[],
  ): Promise<bigint | null> {
    if (cursor.lastBlockHash && headers[0]!.parentHash !== cursor.lastBlockHash) {
      await this.rollbackToAncestor(chainId, cursor.lastBlock);
      return cursor.lastBlock;
    }
    for (let i = 1; i < headers.length; i++) {
      if (headers[i]!.parentHash !== headers[i - 1]!.hash) {
        await this.rollbackToAncestor(chainId, cursor.lastBlock);
        return cursor.lastBlock;
      }
    }
    return null;
  }

  private async rollbackToAncestor(chainId: bigint, fromBlock: bigint): Promise<void> {
    const lookup: AncestorLookup = {
      getStoredHash: async (n) => (await getProcessedBlock(chainId, n))?.blockHash ?? null,
      getCanonicalHash: async (n) =>
        (await withRetry(() => this.provider.getBlock(Number(n))))?.hash ?? null,
    };
    const ancestor = await findCommonAncestor(lookup, fromBlock);
    const ancestorHash =
      (await getProcessedBlock(chainId, ancestor))?.blockHash ??
      (await withRetry(() => this.provider.getBlock(Number(ancestor))))?.hash ??
      null;

    this.log.warn(
      { from: fromBlock.toString(), ancestor: ancestor.toString() },
      'reorg detected, rolling back',
    );

    await prisma.$transaction(async (tx) => {
      await deleteEventsAbove(chainId, ancestor, tx);
      await deleteSnapshotsAbove(chainId, ancestor, tx);
      await deleteBlocksAbove(chainId, ancestor, tx);
      await saveCursor(
        chainId,
        { lastBlock: ancestor, lastBlockHash: ancestorHash, caughtUp: true },
        tx,
      );
    });
  }
}
