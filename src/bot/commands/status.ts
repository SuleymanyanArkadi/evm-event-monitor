import type { Context } from 'telegraf';
import { listAdminAlerts, listSubscriptions } from '../../db/subscriptionsRepo.js';
import { findContractByChainAndAddress } from '../contractLookup.js';
import { chatIdOf } from './args.js';

function labelFor(chainId: bigint, address: string): string {
  return findContractByChainAndAddress(chainId, address)?.key ?? `${address} (chain ${chainId})`;
}

export async function handleStatus(ctx: Context): Promise<void> {
  const chatId = chatIdOf(ctx);
  if (chatId === null) return;

  const [subs, adminSubs] = await Promise.all([listSubscriptions(chatId), listAdminAlerts(chatId)]);

  const lines = [
    'Event subscriptions:',
    subs.length
      ? subs.map((s) => `- ${labelFor(s.chainId, s.contractAddress)}`).join('\n')
      : '(none — /subscribe <contract>)',
    '',
    'Admin alerts:',
    adminSubs.length
      ? adminSubs.map((s) => `- ${labelFor(s.chainId, s.contractAddress)}`).join('\n')
      : '(none — /admin_alerts <contract>)',
  ];

  await ctx.reply(lines.join('\n'));
}
