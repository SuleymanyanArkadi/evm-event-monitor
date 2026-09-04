import { buildServer } from './api/server.js';
import { env, requireEnv } from './config/env.js';
import { logger } from './common/logger.js';

requireEnv(['DATABASE_URL']);

const app = buildServer();

app
  .listen({ port: Number(env.API_PORT), host: env.API_HOST })
  .then(() => logger.info({ port: env.API_PORT }, 'API listening'))
  .catch((err) => {
    logger.error(err, 'failed to start API');
    process.exit(1);
  });
