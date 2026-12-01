import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from './client.js';

type Client = PrismaClient | Prisma.TransactionClient;

export interface ProcessedBlockRow {
  blockNumber: bigint;
  blockHash: string;
  parentHash: string;
}

export async function insertProcessedBlocks(
  chainId: bigint,
  blocks: ProcessedBlockRow[],
  client: Client = prisma,
): Promise<void> {
  if (blocks.length === 0) return;
  await client.processedBlock.createMany({
    data: blocks.map((b) => ({ chainId, ...b })),
    skipDuplicates: true,
  });
}

export async function getProcessedBlock(
  chainId: bigint,
  blockNumber: bigint,
  client: Client = prisma,
): Promise<ProcessedBlockRow | null> {
  const row = await client.processedBlock.findUnique({
    where: { chainId_blockNumber: { chainId, blockNumber } },
  });
  return row
    ? { blockNumber: row.blockNumber, blockHash: row.blockHash, parentHash: row.parentHash }
    : null;
}

/** Used by reorg rollback: discards processed-block records above the common
 * ancestor found by indexer/reorg.ts. */
export async function deleteBlocksAbove(
  chainId: bigint,
  blockNumber: bigint,
  client: Client = prisma,
): Promise<void> {
  await client.processedBlock.deleteMany({ where: { chainId, blockNumber: { gt: blockNumber } } });
}

/** Keeps the LIVE-mode hash-tracking window bounded — see docs/architecture.md: this table is a
 * rolling window, not a growing history. */
export async function pruneBlocksBelow(
  chainId: bigint,
  blockNumber: bigint,
  client: Client = prisma,
): Promise<void> {
  await client.processedBlock.deleteMany({ where: { chainId, blockNumber: { lt: blockNumber } } });
}
