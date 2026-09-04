import type { FastifyInstance } from 'fastify';
import { prisma } from '../../db/client.js';

/**
 * Stage 0 scaffolding: just proves the API process is up and can reach Postgres.
 * Stage 4 extends this with per-chain `caught_up`/lag (from indexer_cursor), which
 * is the more useful signal once the indexer is actually running.
 */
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
    return { status: 'ok', db: 'ok' };
  });
}
