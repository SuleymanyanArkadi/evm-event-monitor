import { Telegraf } from 'telegraf';
import { env, requireEnv } from '../config/env.js';
import { handleAdminAlertsOff, handleAdminAlertsOn } from './commands/adminAlerts.js';
import { handleStart } from './commands/start.js';
import { handleStatus } from './commands/status.js';
import { handleSubscribe } from './commands/subscribe.js';
import { handleUnsubscribe } from './commands/unsubscribe.js';

export function buildBot(): Telegraf {
  requireEnv(['TELEGRAM_BOT_TOKEN']);
  const bot = new Telegraf(env.TELEGRAM_BOT_TOKEN as string);

  bot.start(handleStart);
  bot.command('subscribe', handleSubscribe);
  bot.command('unsubscribe', handleUnsubscribe);
  bot.command('admin_alerts', handleAdminAlertsOn);
  bot.command('unadmin_alerts', handleAdminAlertsOff);
  bot.command('status', handleStatus);

  return bot;
}
