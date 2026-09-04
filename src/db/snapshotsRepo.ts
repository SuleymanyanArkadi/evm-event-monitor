import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from './client.js';

type Client = PrismaClient | Prisma.TransactionClient;

export interface SnapshotRow {
  chainId: bigint;
  contractAddress: string;
  blockNumber: bigint;
  blockTimestamp: Date;
  data: Prisma.InputJsonValue;
}

export async function insertSnapshot(row: SnapshotRow, client: Client = prisma): Promise<void> {
  await client.stateSnapshot.create({ data: row });
}

/** The "latest state" read the REST API's /state endpoint serves. */
export async function getLatestSnapshot(
  chainId: bigint,
  contractAddress: string,
  client: Client = prisma,
) {
  return client.stateSnapshot.findFirst({
    where: { chainId, contractAddress },
    orderBy: { blockNumber: 'desc' },
  });
}

export async function getSnapshotHistory(
  chainId: bigint,
  contractAddress: string,
  limit: number,
  client: Client = prisma,
) {
  return client.stateSnapshot.findMany({
    where: { chainId, contractAddress },
    orderBy: { blockNumber: 'desc' },
    take: limit,
  });
}

/** Used by reorg rollback: discards snapshots taken at blocks no longer on the
 * canonical chain. */
export async function deleteSnapshotsAbove(
  chainId: bigint,
  blockNumber: bigint,
  client: Client = prisma,
): Promise<void> {
  await client.stateSnapshot.deleteMany({ where: { chainId, blockNumber: { gt: blockNumber } } });
}
