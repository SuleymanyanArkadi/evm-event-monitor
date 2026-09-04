import Fastify, { type FastifyBaseLogger } from 'fastify';
import { logger } from '../common/logger.js';
import { registerHealthRoute } from './routes/health.js';

export function buildServer() {
  // pino's Logger type and Fastify's FastifyBaseLogger structurally diverge just
  // enough (msgPrefix, etc.) to need this cast — the shared logger is still a
  // fully compatible pino instance at runtime.
  const app = Fastify({ loggerInstance: logger as unknown as FastifyBaseLogger });
  registerHealthRoute(app);
  // Stage 4 adds: registerEventsRoute(app), registerStateRoute(app).
  return app;
}
