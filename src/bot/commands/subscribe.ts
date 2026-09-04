import type { Context } from 'telegraf';
import { addSubscription } from '../../db/subscriptionsRepo.js';
import { initNotifyCursorIfMissing } from '../../db/notifyCursorRepo.js';
import { findContractByKey, listContractKeys } from '../contractLookup.js';
import { chatIdOf, firstArg } from './args.js';

export async function handleSubscribe(ctx: Context): Promise<void> {
  const chatId = chatIdOf(ctx);
  if (chatId === null) return;

  const key = firstArg(ctx);
  if (!key) {
    await ctx.reply(`Usage: /subscribe <contract>\nAvailable: ${listContractKeys().join(', ')}`);
    return;
  }

  const contract = findContractByKey(key);
  if (!contract) {
    await ctx.reply(`Unknown contract "${key}". Available: ${listContractKeys().join(', ')}`);
    return;
  }

  // Order matters: seed the notify cursor (a no-op if it already exists) before
  // adding the subscription row, so there's never a window where the
  // subscription exists but the cursor doesn't.
  await initNotifyCursorIfMissing(chatId);
  await addSubscription(chatId, BigInt(contract.chainId), contract.address);

  await ctx.reply(
    `Subscribed to ${contract.key} (${contract.address} on chain ${contract.chainId}). You'll get a message for new events from now on.`,
  );
}
