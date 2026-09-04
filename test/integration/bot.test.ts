import type { Context, Telegraf } from 'telegraf';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleAdminAlertsOff, handleAdminAlertsOn } from '../../src/bot/commands/adminAlerts.js';
import { handleStart } from '../../src/bot/commands/start.js';
import { handleStatus } from '../../src/bot/commands/status.js';
import { handleSubscribe } from '../../src/bot/commands/subscribe.js';
import { handleUnsubscribe } from '../../src/bot/commands/unsubscribe.js';
import { Notifier } from '../../src/bot/notifier.js';
import { prisma } from '../../src/db/client.js';
import { insertEvents } from '../../src/db/eventsRepo.js';
import { resetDb } from './helpers/db.js';

const CHAT_ID = 555_555n;
const CHAIN_ID = 1n;
const STAKING = '0x3eeEe941402D2455926c3230dc2F1626a9E50cdA';

function fakeCtx(text: string, chatId = CHAT_ID) {
  return {
    chat: { id: Number(chatId) },
    message: { text },
    reply: vi.fn().mockResolvedValue(undefined),
  } as unknown as Context;
}

function fakeBot() {
  return { telegram: { sendMessage: vi.fn().mockResolvedValue(undefined) } } as unknown as Telegraf;
}

async function markCaughtUp(): Promise<void> {
  await prisma.indexerCursor.upsert({
    where: { chainId: CHAIN_ID },
    create: { chainId: CHAIN_ID, lastBlock: 1000n, lastBlockHash: '0xhash', caughtUp: true },
    update: { caughtUp: true },
  });
}

describe('Bot commands + notifier (seeded Postgres, fake Telegraf ctx)', () => {
  beforeEach(async () => {
    await resetDb();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('/subscribe, /unsubscribe, /status', () => {
    it('subscribes, seeds the notify cursor, and shows up in /status', async () => {
      const ctx = fakeCtx('/subscribe tpy-staking');
      await handleSubscribe(ctx);

      expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining('Subscribed to tpy-staking'));

      const sub = await prisma.telegramSubscription.findFirst({ where: { chatId: CHAT_ID } });
      expect(sub?.contractAddress).toBe(STAKING);

      const cursor = await prisma.telegramNotifyCursor.findUnique({ where: { chatId: CHAT_ID } });
      expect(cursor).not.toBeNull();

      const statusCtx = fakeCtx('/status');
      await handleStatus(statusCtx);
      expect(statusCtx.reply).toHaveBeenCalledWith(expect.stringContaining('tpy-staking'));
    });

    it('rejects an unknown contract key without touching the DB', async () => {
      const ctx = fakeCtx('/subscribe not-a-real-contract');
      await handleSubscribe(ctx);
      expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining('Unknown contract'));
      expect(await prisma.telegramSubscription.count()).toBe(0);
    });

    it('unsubscribes cleanly', async () => {
      await handleSubscribe(fakeCtx('/subscribe tpy-staking'));
      const ctx = fakeCtx('/unsubscribe tpy-staking');
      await handleUnsubscribe(ctx);
      expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining('Unsubscribed'));
      expect(await prisma.telegramSubscription.count()).toBe(0);
    });

    it('does NOT reset an already-seeded notify cursor when subscribing to a second contract', async () => {
      await handleSubscribe(fakeCtx('/subscribe tpy-staking'));
      const cursorBefore = await prisma.telegramNotifyCursor.findUnique({
        where: { chatId: CHAT_ID },
      });

      // Simulate real events landing after the first subscription but before the second.
      await insertEvents([
        {
          chainId: CHAIN_ID,
          contractAddress: '0x968Cbe62c830A0Ccf4381614662398505657A2A9',
          eventName: 'Transfer',
          blockNumber: 1n,
          blockHash: '0xb',
          blockTimestamp: new Date(),
          txHash: '0xnew',
          logIndex: 0,
          args: {},
          rawTopics: [],
          rawData: '0x',
        },
      ]);

      await handleSubscribe(fakeCtx('/subscribe tpy-token'));
      const cursorAfter = await prisma.telegramNotifyCursor.findUnique({
        where: { chatId: CHAT_ID },
      });

      expect(cursorAfter?.lastEventId).toBe(cursorBefore?.lastEventId);
    });
  });

  describe('/admin_alerts, /unadmin_alerts', () => {
    it('toggles admin alerts independently of regular subscriptions', async () => {
      const onCtx = fakeCtx('/admin_alerts tpy-staking');
      await handleAdminAlertsOn(onCtx);
      expect(onCtx.reply).toHaveBeenCalledWith(expect.stringContaining('Admin alerts enabled'));
      expect(await prisma.telegramAdminAlert.count()).toBe(1);
      expect(await prisma.telegramSubscription.count()).toBe(0); // no regular subscription created

      const offCtx = fakeCtx('/unadmin_alerts tpy-staking');
      await handleAdminAlertsOff(offCtx);
      expect(await prisma.telegramAdminAlert.count()).toBe(0);
    });
  });

  describe('/start', () => {
    it('lists the configured contracts', async () => {
      const ctx = fakeCtx('/start');
      await handleStart(ctx);
      expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining('tpy-staking'));
    });
  });

  describe('Notifier', () => {
    it('does not send anything while the chain is not caught up (still backfilling)', async () => {
      await handleSubscribe(fakeCtx('/subscribe tpy-staking'));
      await insertEvents([
        {
          chainId: CHAIN_ID,
          contractAddress: STAKING,
          eventName: 'Stake',
          blockNumber: 1n,
          blockHash: '0xb',
          blockTimestamp: new Date(),
          txHash: '0xtx',
          logIndex: 0,
          args: { amount: '1' },
          rawTopics: [],
          rawData: '0x',
        },
      ]);
      // Deliberately not calling markCaughtUp() — chain is still backfilling.

      const bot = fakeBot();
      await new Notifier(bot).tick();

      expect(bot.telegram.sendMessage).not.toHaveBeenCalled();
    });

    it('delivers a subscribed event once caught up, and does not re-deliver on the next tick', async () => {
      await handleSubscribe(fakeCtx('/subscribe tpy-staking'));
      await markCaughtUp();
      await insertEvents([
        {
          chainId: CHAIN_ID,
          contractAddress: STAKING,
          eventName: 'Stake',
          blockNumber: 1n,
          blockHash: '0xb',
          blockTimestamp: new Date(),
          txHash: '0xtx',
          logIndex: 0,
          args: { user: '0x1', pid: '0', amount: '42' },
          rawTopics: [],
          rawData: '0x',
        },
      ]);

      const bot = fakeBot();
      const notifier = new Notifier(bot);
      await notifier.tick();

      expect(bot.telegram.sendMessage).toHaveBeenCalledTimes(1);
      expect(bot.telegram.sendMessage).toHaveBeenCalledWith(
        CHAT_ID.toString(),
        expect.stringContaining('Stake'),
      );

      await notifier.tick(); // second tick: nothing new
      expect(bot.telegram.sendMessage).toHaveBeenCalledTimes(1);
    });

    it('never delivers history from before the subscription was created', async () => {
      await markCaughtUp();
      // An event exists BEFORE anyone subscribes.
      await insertEvents([
        {
          chainId: CHAIN_ID,
          contractAddress: STAKING,
          eventName: 'Stake',
          blockNumber: 1n,
          blockHash: '0xb',
          blockTimestamp: new Date(),
          txHash: '0xold',
          logIndex: 0,
          args: {},
          rawTopics: [],
          rawData: '0x',
        },
      ]);

      await handleSubscribe(fakeCtx('/subscribe tpy-staking'));

      const bot = fakeBot();
      await new Notifier(bot).tick();

      expect(bot.telegram.sendMessage).not.toHaveBeenCalled();
    });

    it('sends both a regular and an admin/large-amount alert for a qualifying event when both are opted into', async () => {
      await handleSubscribe(fakeCtx('/subscribe tpy-staking'));
      await handleAdminAlertsOn(fakeCtx('/admin_alerts tpy-staking'));
      await markCaughtUp();

      await insertEvents([
        {
          chainId: CHAIN_ID,
          contractAddress: STAKING,
          eventName: 'Unstake',
          blockNumber: 1n,
          blockHash: '0xb',
          blockTimestamp: new Date(),
          txHash: '0xtx',
          logIndex: 0,
          // Exceeds contracts.example.ts's configured Unstake threshold.
          args: { user: '0x1', pid: '0', amount: '999999999999999' },
          rawTopics: [],
          rawData: '0x',
        },
      ]);

      const bot = fakeBot();
      await new Notifier(bot).tick();

      // One regular "you follow this contract" message + one large-amount alert.
      expect(bot.telegram.sendMessage).toHaveBeenCalledTimes(2);
      const messages = (bot.telegram.sendMessage as ReturnType<typeof vi.fn>).mock.calls.map(
        (call: unknown[]) => call[1] as string,
      );
      expect(messages.some((m) => m.includes('🔔'))).toBe(true);
      expect(messages.some((m) => m.includes('🐋'))).toBe(true);
    });
  });
});
