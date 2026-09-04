import { buildBot } from './bot/bot.js';
import { Notifier } from './bot/notifier.js';
import { logger } from './common/logger.js';
import { requireEnv } from './config/env.js';

requireEnv(['DATABASE_URL', 'TELEGRAM_BOT_TOKEN']);

const NOTIFY_POLL_INTERVAL_MS = 5_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const bot = buildBot();
const notifier = new Notifier(bot);

async function notifyLoop(): Promise<void> {
  for (;;) {
    try {
      await notifier.tick();
    } catch (err) {
      logger.error(err, 'notifier tick failed');
    }
    await sleep(NOTIFY_POLL_INTERVAL_MS);
  }
}

bot
  .launch()
  .then(() => logger.info('telegram bot started'))
  .catch((err) => {
    logger.error(err, 'failed to launch telegram bot');
    process.exit(1);
  });

void notifyLoop();

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
