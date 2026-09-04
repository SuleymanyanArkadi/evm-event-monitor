import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from './client.js';

type Client = PrismaClient | Prisma.TransactionClient;

export interface CursorState {
  lastBlock: bigint;
  lastBlockHash: string | null;
  caughtUp: boolean;
}

export async function getCursor(
  chainId: bigint,
  client: Client = prisma,
): Promise<CursorState | null> {
  const row = await client.indexerCursor.findUnique({ where: { chainId } });
  if (!row) return null;
  return { lastBlock: row.lastBlock, lastBlockHash: row.lastBlockHash, caughtUp: row.caughtUp };
}

/** Creates the cursor row the first time a chain is indexed, starting it one block
 * before its earliest configured contract's deploy block. No-op if it already
 * exists (idempotent — safe to call on every startup). */
export async function initCursor(
  chainId: bigint,
  startBlock: bigint,
  client: Client = prisma,
): Promise<CursorState> {
  const existing = await getCursor(chainId, client);
  if (existing) return existing;

  const row = await client.indexerCursor.create({
    data: { chainId, lastBlock: startBlock - 1n, lastBlockHash: null, caughtUp: false },
  });
  return { lastBlock: row.lastBlock, lastBlockHash: row.lastBlockHash, caughtUp: row.caughtUp };
}

export async function saveCursor(
  chainId: bigint,
  state: CursorState,
  client: Client = prisma,
): Promise<void> {
  await client.indexerCursor.update({
    where: { chainId },
    data: {
      lastBlock: state.lastBlock,
      lastBlockHash: state.lastBlockHash,
      caughtUp: state.caughtUp,
    },
  });
}
