import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from './client.js';

type Client = PrismaClient | Prisma.TransactionClient;

/**
 * Idempotent: only creates a cursor row (seeded to the current MAX(events.id),
 * never zero) the first time a chat ever subscribes to anything. An *existing*
 * cursor is never touched here — resetting it forward on every later
 * subscription would skip already-pending events for contracts the chat was
 * already subscribed to. Safe to call on every /subscribe and /admin_alerts.
 */
export async function initNotifyCursorIfMissing(
  chatId: bigint,
  client: Client = prisma,
): Promise<void> {
  const existing = await client.telegramNotifyCursor.findUnique({ where: { chatId } });
  if (existing) return;

  const maxEvent = await client.event.aggregate({ _max: { id: true } });
  const lastEventId = maxEvent._max.id ?? 0n;
  await client.telegramNotifyCursor.create({ data: { chatId, lastEventId } });
}

export function listNotifyCursors(client: Client = prisma) {
  return client.telegramNotifyCursor.findMany();
}

export async function advanceNotifyCursor(
  chatId: bigint,
  lastEventId: bigint,
  client: Client = prisma,
): Promise<void> {
  await client.telegramNotifyCursor.update({ where: { chatId }, data: { lastEventId } });
}
