import type { Context } from 'telegraf';
import { listContractKeys } from '../contractLookup.js';

export async function handleStart(ctx: Context): Promise<void> {
  await ctx.reply(
    [
      'EVM Event Monitor bot.',
      '',
      `Available contracts: ${listContractKeys().join(', ')}`,
      '',
      '/subscribe <contract> — get a message for every new event from that contract',
      '/unsubscribe <contract>',
      '/admin_alerts <contract> — separate opt-in: role/owner changes, pauses, and large withdrawals',
      '/unadmin_alerts <contract>',
      '/status — show your current subscriptions',
      '',
      'Subscribing only affects events from now on — you will not receive past history.',
    ].join('\n'),
  );
}
