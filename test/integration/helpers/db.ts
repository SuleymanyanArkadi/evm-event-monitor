import { prisma } from '../../../src/db/client.js';

const TABLES = [
  'events',
  'processed_blocks',
  'state_snapshots',
  'indexer_cursor',
  'telegram_subscriptions',
  'telegram_admin_alerts',
  'telegram_notify_cursor',
];

export async function resetDb(): Promise<void> {
  await prisma.$executeRawUnsafe(
    `TRUNCATE TABLE ${TABLES.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY CASCADE`,
  );
}
