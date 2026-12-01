import type { Telegraf } from 'telegraf';
import { childLogger } from '../common/logger.js';
import { prisma } from '../db/client.js';
import { advanceNotifyCursor, listNotifyCursors } from '../db/notifyCursorRepo.js';
import { isAdminEvent, matchLargeAmountAlert } from './adminRules.js';
import { findContractByChainAndAddress } from './contractLookup.js';
import {
  formatAdminEventMessage,
  formatEventMessage,
  formatLargeAmountMessage,
} from './formatMessage.js';

const BATCH_SIZE = 100;
const log = childLogger({ module: 'notifier' });

function subscriptionKey(chainId: bigint, address: string): string {
  return `${chainId}:${address.toLowerCase()}`;
}

/**
 * Polling outbox: reads new events past each chat's cursor and pushes any that
 * match their subscriptions or admin alerts, then advances the cursor. Gated on
 * `indexer_cursor.caughtUp` per chain — see docs/architecture.md's "Notifications"
 * section — so events discovered by BACKFILL are never mistaken for live activity,
 * and a chat's own cursor (seeded at subscribe time — see notifyCursorRepo) means
 * a new subscriber never receives a contract's history either.
 */
export class Notifier {
  constructor(private readonly bot: Telegraf) {}

  async tick(): Promise<void> {
    const caughtUpChains = await prisma.indexerCursor.findMany({
      where: { caughtUp: true },
      select: { chainId: true },
    });
    if (caughtUpChains.length === 0) return;
    const caughtUpChainIds = new Set(caughtUpChains.map((c) => c.chainId));

    const cursors = await listNotifyCursors();
    for (const cursor of cursors) {
      await this.deliverForChat(cursor.chatId, cursor.lastEventId, caughtUpChainIds);
    }
  }

  private async deliverForChat(
    chatId: bigint,
    lastEventId: bigint,
    caughtUpChainIds: Set<bigint>,
  ): Promise<void> {
    const [subs, adminSubs] = await Promise.all([
      prisma.telegramSubscription.findMany({ where: { chatId } }),
      prisma.telegramAdminAlert.findMany({ where: { chatId } }),
    ]);
    if (subs.length === 0 && adminSubs.length === 0) return;

    const relevantChainIds = [...new Set([...subs, ...adminSubs].map((s) => s.chainId))].filter(
      (id) => caughtUpChainIds.has(id),
    );
    if (relevantChainIds.length === 0) return;

    const events = await prisma.event.findMany({
      where: { id: { gt: lastEventId }, chainId: { in: relevantChainIds } },
      orderBy: { id: 'asc' },
      take: BATCH_SIZE,
    });
    if (events.length === 0) return;

    const subKeys = new Set(subs.map((s) => subscriptionKey(s.chainId, s.contractAddress)));
    const adminKeys = new Set(adminSubs.map((s) => subscriptionKey(s.chainId, s.contractAddress)));

    for (const event of events) {
      const key = subscriptionKey(event.chainId, event.contractAddress);
      const contract = findContractByChainAndAddress(event.chainId, event.contractAddress);
      const label = contract?.key ?? event.contractAddress;

      if (subKeys.has(key)) {
        await this.send(chatId, formatEventMessage(event, label));
      }

      if (adminKeys.has(key) && contract) {
        const args = (event.args ?? {}) as Record<string, unknown>;
        if (isAdminEvent(event.eventName, contract)) {
          await this.send(chatId, formatAdminEventMessage(event, label));
        }
        const alert = matchLargeAmountAlert(event.eventName, args, contract);
        if (alert) {
          await this.send(
            chatId,
            formatLargeAmountMessage(event, label, alert, args[alert.argName] as string),
          );
        }
      }
    }

    const maxId = events[events.length - 1]!.id;
    await advanceNotifyCursor(chatId, maxId);
  }

  private async send(chatId: bigint, text: string): Promise<void> {
    try {
      await this.bot.telegram.sendMessage(chatId.toString(), text);
    } catch (err) {
      log.error({ chatId: chatId.toString(), err }, 'failed to send telegram notification');
    }
  }
}
