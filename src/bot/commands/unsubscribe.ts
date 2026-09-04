import type { Context } from 'telegraf';
import { removeSubscription } from '../../db/subscriptionsRepo.js';
import { findContractByKey, listContractKeys } from '../contractLookup.js';
import { chatIdOf, firstArg } from './args.js';

export async function handleUnsubscribe(ctx: Context): Promise<void> {
  const chatId = chatIdOf(ctx);
  if (chatId === null) return;

  const key = firstArg(ctx);
  if (!key) {
    await ctx.reply(`Usage: /unsubscribe <contract>\nAvailable: ${listContractKeys().join(', ')}`);
    return;
  }

  const contract = findContractByKey(key);
  if (!contract) {
    await ctx.reply(`Unknown contract "${key}". Available: ${listContractKeys().join(', ')}`);
    return;
  }

  const removed = await removeSubscription(chatId, BigInt(contract.chainId), contract.address);
  await ctx.reply(
    removed > 0
      ? `Unsubscribed from ${contract.key}.`
      : `You weren't subscribed to ${contract.key}.`,
  );
}
