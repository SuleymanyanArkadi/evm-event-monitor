import { logger } from './common/logger.js';

// Stage 5 replaces this with the real Telegraf bot (subscribe/unsubscribe/
// admin_alerts commands + the notifier polling loop — see PLAN.md).
logger.warn(
  'Telegram bot is not implemented yet (Stage 5) — the indexer and API run fine without it.',
);
process.exit(0);
