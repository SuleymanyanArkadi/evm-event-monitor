import type { Context } from 'telegraf';
import { addAdminAlert, removeAdminAlert } from '../../db/subscriptionsRepo.js';
import { initNotifyCursorIfMissing } from '../../db/notifyCursorRepo.js';
import { findContractByKey, listContractKeys } from '../contractLookup.js';
import { chatIdOf, firstArg } from './args.js';

/** Separate opt-in from /subscribe: admin-action and large-withdrawal alerts for
 * a contract, independent of whether the chat also subscribed to its regular
 * events — see PLAN.md. */
export async function handleAdminAlertsOn(ctx: Context): Promise<void> {
  const chatId = chatIdOf(ctx);
  if (chatId === null) return;

  const key = firstArg(ctx);
  if (!key) {
    await ctx.reply(`Usage: /admin_alerts <contract>\nAvailable: ${listContractKeys().join(', ')}`);
    return;
  }

  const contract = findContractByKey(key);
  if (!contract) {
    await ctx.reply(`Unknown contract "${key}". Available: ${listContractKeys().join(', ')}`);
    return;
  }

  await initNotifyCursorIfMissing(chatId);
  await addAdminAlert(chatId, BigInt(contract.chainId), contract.address);
  await ctx.reply(
    `Admin alerts enabled for ${contract.key}: role/owner changes, pauses, and large withdrawals.`,
  );
}

export async function handleAdminAlertsOff(ctx: Context): Promise<void> {
  const chatId = chatIdOf(ctx);
  if (chatId === null) return;

  const key = firstArg(ctx);
  if (!key) {
    await ctx.reply(
      `Usage: /unadmin_alerts <contract>\nAvailable: ${listContractKeys().join(', ')}`,
    );
    return;
  }

  const contract = findContractByKey(key);
  if (!contract) {
    await ctx.reply(`Unknown contract "${key}". Available: ${listContractKeys().join(', ')}`);
    return;
  }

  const removed = await removeAdminAlert(chatId, BigInt(contract.chainId), contract.address);
  await ctx.reply(
    removed > 0
      ? `Admin alerts disabled for ${contract.key}.`
      : `Admin alerts weren't enabled for ${contract.key}.`,
  );
}
