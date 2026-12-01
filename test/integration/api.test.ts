import type { FastifyInstance } from 'fastify';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildServer } from '../../src/api/server.js';
import { prisma } from '../../src/db/client.js';
import { initCursor, saveCursor } from '../../src/db/cursorRepo.js';
import { insertEvents } from '../../src/db/eventsRepo.js';
import { insertSnapshot } from '../../src/db/snapshotsRepo.js';
import { resetDb } from './helpers/db.js';

const CHAIN_ID = 1n;
const CONTRACT_A = '0x3eeEe941402D2455926c3230dc2F1626a9E50cdA';
const CONTRACT_B = '0x968Cbe62c830A0Ccf4381614662398505657A2A9';

function makeEvent(overrides: Partial<Parameters<typeof insertEvents>[0][number]> = {}) {
  return {
    chainId: CHAIN_ID,
    contractAddress: CONTRACT_A,
    eventName: 'Unstake',
    blockNumber: 100n,
    blockHash: '0xblock',
    blockTimestamp: new Date('2023-01-18T00:00:00Z'),
    txHash: '0xtx',
    logIndex: 0,
    args: { amount: '5000000000' },
    rawTopics: ['0xtopic0'],
    rawData: '0xdata',
    ...overrides,
  };
}

describe('REST API (seeded Postgres, no chain/anvil needed)', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    await resetDb();
    app = buildServer();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('GET /events', () => {
    it('filters by chainId, contractAddress, and eventName, serializing bigints as strings', async () => {
      await insertEvents([
        makeEvent({ eventName: 'Unstake', blockNumber: 100n, logIndex: 0, txHash: '0xa' }),
        makeEvent({ eventName: 'Stake', blockNumber: 101n, logIndex: 0, txHash: '0xb' }),
        makeEvent({
          contractAddress: CONTRACT_B,
          eventName: 'Transfer',
          blockNumber: 102n,
          logIndex: 0,
          txHash: '0xc',
        }),
      ]);

      const res = await app.inject({
        method: 'GET',
        url: `/events?chainId=1&contractAddress=${CONTRACT_A}&eventName=Unstake`,
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.events).toHaveLength(1);
      expect(body.events[0].eventName).toBe('Unstake');
      // Every chain-native numeric field must be a string, never a JSON number.
      expect(typeof body.events[0].chainId).toBe('string');
      expect(typeof body.events[0].blockNumber).toBe('string');
      expect(typeof body.events[0].id).toBe('string');
      expect(body.nextCursor).toBeNull();
    });

    it('matches contractAddress regardless of the letter case in the query', async () => {
      await insertEvents([makeEvent()]);

      const res = await app.inject({
        method: 'GET',
        url: `/events?contractAddress=${CONTRACT_A.toLowerCase()}`,
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().events).toHaveLength(1);
    });

    it('paginates via cursor without skipping or repeating rows', async () => {
      await insertEvents(
        Array.from({ length: 5 }, (_, i) =>
          makeEvent({ blockNumber: BigInt(100 + i), logIndex: 0, txHash: `0x${i}` }),
        ),
      );

      const page1 = await app.inject({ method: 'GET', url: '/events?limit=2' });
      const page1Body = page1.json();
      expect(page1Body.events).toHaveLength(2);
      expect(page1Body.nextCursor).not.toBeNull();

      const page2 = await app.inject({
        method: 'GET',
        url: `/events?limit=2&cursor=${page1Body.nextCursor}`,
      });
      const page2Body = page2.json();
      expect(page2Body.events).toHaveLength(2);

      const page1Ids = page1Body.events.map((e: { id: string }) => e.id);
      const page2Ids = page2Body.events.map((e: { id: string }) => e.id);
      expect(new Set([...page1Ids, ...page2Ids]).size).toBe(4); // no overlap
    });

    it('rejects a malformed query param with 400 rather than erroring on bad BigInt input', async () => {
      const res = await app.inject({ method: 'GET', url: '/events?chainId=not-a-number' });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('GET /state/:contractAddress', () => {
    it('returns the latest snapshot', async () => {
      await insertSnapshot({
        chainId: CHAIN_ID,
        contractAddress: CONTRACT_A,
        blockNumber: 200n,
        blockTimestamp: new Date('2024-01-01T00:00:00Z'),
        data: { totalStakes: '123456789012345678' },
      });
      await insertSnapshot({
        chainId: CHAIN_ID,
        contractAddress: CONTRACT_A,
        blockNumber: 300n, // newer
        blockTimestamp: new Date('2024-02-01T00:00:00Z'),
        data: { totalStakes: '999999999999999999' },
      });

      const res = await app.inject({
        method: 'GET',
        url: `/state/${CONTRACT_A}?chainId=1`,
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.blockNumber).toBe('300');
      expect(body.data.totalStakes).toBe('999999999999999999');
    });

    it('accepts a lowercase address in the path', async () => {
      await insertSnapshot({
        chainId: CHAIN_ID,
        contractAddress: CONTRACT_A,
        blockNumber: 200n,
        blockTimestamp: new Date('2024-01-01T00:00:00Z'),
        data: {},
      });

      const url = `/state/${CONTRACT_A.toLowerCase()}`;
      const latest = await app.inject({ method: 'GET', url: `${url}?chainId=1` });
      const history = await app.inject({ method: 'GET', url: `${url}/history?chainId=1` });

      expect(latest.statusCode).toBe(200);
      expect(history.json().snapshots).toHaveLength(1);
    });

    it('404s when no snapshot has been recorded yet', async () => {
      const res = await app.inject({ method: 'GET', url: `/state/${CONTRACT_A}?chainId=1` });
      expect(res.statusCode).toBe(404);
    });

    it('requires chainId', async () => {
      const res = await app.inject({ method: 'GET', url: `/state/${CONTRACT_A}` });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('GET /state/:contractAddress/history', () => {
    it('returns recent snapshots newest-first, bounded by limit', async () => {
      for (let i = 0; i < 5; i++) {
        await insertSnapshot({
          chainId: CHAIN_ID,
          contractAddress: CONTRACT_A,
          blockNumber: BigInt(100 + i),
          blockTimestamp: new Date(),
          data: { i },
        });
      }

      const res = await app.inject({
        method: 'GET',
        url: `/state/${CONTRACT_A}/history?chainId=1&limit=3`,
      });

      const body = res.json();
      expect(body.snapshots).toHaveLength(3);
      expect(body.snapshots[0].blockNumber).toBe('104');
      expect(body.snapshots[2].blockNumber).toBe('102');
    });
  });

  describe('GET /health', () => {
    it('reports db ok and per-chain cursor state', async () => {
      await initCursor(CHAIN_ID, 100n);
      await saveCursor(CHAIN_ID, { lastBlock: 150n, lastBlockHash: '0xabc', caughtUp: true });

      const res = await app.inject({ method: 'GET', url: '/health' });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.status).toBe('ok');
      expect(body.db).toBe('ok');
      const ethereum = body.chains.find((c: { chainId: number }) => c.chainId === 1);
      expect(ethereum.lastBlock).toBe('150');
      expect(ethereum.caughtUp).toBe(true);
      expect(ethereum.stale).toBe(false);
    });
  });
});
