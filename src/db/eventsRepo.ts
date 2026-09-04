import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from './client.js';

type Client = PrismaClient | Prisma.TransactionClient;

export interface EventRow {
  chainId: bigint;
  contractAddress: string;
  eventName: string;
  blockNumber: bigint;
  blockHash: string;
  blockTimestamp: Date;
  txHash: string;
  logIndex: number;
  args: Prisma.InputJsonValue;
  rawTopics: string[];
  rawData: string;
}

/** Idempotent insert: `skipDuplicates` compiles to `INSERT ... ON CONFLICT DO
 * NOTHING` against the (chainId, txHash, logIndex) unique constraint, so
 * reprocessing a block (restart, retried chunk) never creates duplicate rows.
 * Returns how many rows were actually new. */
export async function insertEvents(rows: EventRow[], client: Client = prisma): Promise<number> {
  if (rows.length === 0) return 0;
  const result = await client.event.createMany({ data: rows, skipDuplicates: true });
  return result.count;
}

/** Used by reorg rollback: discards events from blocks that are no longer on the
 * canonical chain. */
export async function deleteEventsAbove(
  chainId: bigint,
  blockNumber: bigint,
  client: Client = prisma,
): Promise<void> {
  await client.event.deleteMany({ where: { chainId, blockNumber: { gt: blockNumber } } });
}
