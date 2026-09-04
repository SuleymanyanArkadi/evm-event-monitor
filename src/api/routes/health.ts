import type { FastifyInstance } from 'fastify';
import { chains } from '../../config/index.js';
import { prisma } from '../../db/client.js';

const STALE_MULTIPLIER = 3; // no update in 3x its own poll interval => flag as stale

/** GET /health — DB connectivity plus, per configured chain, the indexer's
 * cursor state. `caughtUp`/`lastBlock` come straight from indexer_cursor (the
 * API process holds no RPC provider of its own — see PLAN.md, only DATABASE_URL
 * is required to run it). `stale` is a local, RPC-free proxy for "is the indexer
 * actually still ticking": no cursor update in `3x` that chain's own poll
 * interval means something's wrong, independent of what block it's stuck at. */
export function registerHealthRoute(app: FastifyInstance): void {
  app.get('/health', async (_request, reply) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch (err) {
      reply.code(503);
      return {
        status: 'error',
        db: 'unreachable',
        error: err instanceof Error ? err.message : String(err),
      };
    }

    const cursors = await prisma.indexerCursor.findMany();
    const now = Date.now();

    const chainStatuses = chains.map((chain) => {
      const cursor = cursors.find((c) => c.chainId === BigInt(chain.chainId));
      if (!cursor) {
        return { chainId: chain.chainId, name: chain.name, status: 'not started yet' as const };
      }
      const ageMs = now - cursor.updatedAt.getTime();
      return {
        chainId: chain.chainId,
        name: chain.name,
        lastBlock: cursor.lastBlock.toString(),
        caughtUp: cursor.caughtUp,
        updatedAt: cursor.updatedAt.toISOString(),
        stale: ageMs > chain.pollIntervalMs * STALE_MULTIPLIER,
      };
    });

    return { status: 'ok', db: 'ok', chains: chainStatuses };
  });
}
