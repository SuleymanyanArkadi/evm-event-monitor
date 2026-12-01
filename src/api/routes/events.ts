import { getAddress } from 'ethers';
import type { FastifyInstance } from 'fastify';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../db/client.js';

interface EventsQuery {
  chainId?: string;
  contractAddress?: string;
  eventName?: string;
  fromBlock?: string;
  toBlock?: string;
  cursor?: string;
  limit?: string;
}

const MAX_LIMIT = 200;
const DEFAULT_LIMIT = 50;

const querystringSchema = {
  type: 'object',
  properties: {
    chainId: { type: 'string', pattern: '^[0-9]+$' },
    contractAddress: { type: 'string', pattern: '^0x[a-fA-F0-9]{40}$' },
    eventName: { type: 'string', minLength: 1, maxLength: 100 },
    fromBlock: { type: 'string', pattern: '^[0-9]+$' },
    toBlock: { type: 'string', pattern: '^[0-9]+$' },
    // Opaque pagination cursor: the `id` of the last event on the previous page.
    cursor: { type: 'string', pattern: '^[0-9]+$' },
    limit: { type: 'string', pattern: '^[0-9]+$' },
  },
  additionalProperties: false,
} as const;

function serializeEvent(event: {
  id: bigint;
  chainId: bigint;
  contractAddress: string;
  eventName: string;
  blockNumber: bigint;
  blockHash: string;
  blockTimestamp: Date;
  txHash: string;
  logIndex: number;
  args: Prisma.JsonValue;
}) {
  return {
    id: event.id.toString(),
    chainId: event.chainId.toString(),
    contractAddress: event.contractAddress,
    eventName: event.eventName,
    blockNumber: event.blockNumber.toString(),
    blockHash: event.blockHash,
    blockTimestamp: event.blockTimestamp.toISOString(),
    txHash: event.txHash,
    logIndex: event.logIndex,
    args: event.args,
  };
}

/**
 * GET /events — filtered, cursor-paginated. All chain-native numeric fields
 * (chainId, block numbers, the pagination cursor itself) travel as decimal
 * strings, both in the query and the response — never as JSON numbers, for the
 * same BigInt-precision reason the DB layer never uses JS number.
 */
export function registerEventsRoute(app: FastifyInstance): void {
  app.get<{ Querystring: EventsQuery }>(
    '/events',
    { schema: { querystring: querystringSchema } },
    async (request) => {
      const q = request.query;
      const limit = Math.min(MAX_LIMIT, Math.max(1, Number(q.limit) || DEFAULT_LIMIT));

      const where: Prisma.EventWhereInput = {};
      if (q.chainId) where.chainId = BigInt(q.chainId);
      if (q.contractAddress) where.contractAddress = getAddress(q.contractAddress.toLowerCase());
      if (q.eventName) where.eventName = q.eventName;
      if (q.fromBlock || q.toBlock) {
        where.blockNumber = {
          ...(q.fromBlock ? { gte: BigInt(q.fromBlock) } : {}),
          ...(q.toBlock ? { lte: BigInt(q.toBlock) } : {}),
        };
      }
      if (q.cursor) where.id = { gt: BigInt(q.cursor) };

      const rows = await prisma.event.findMany({
        where,
        orderBy: { id: 'asc' },
        take: limit + 1,
      });

      const hasMore = rows.length > limit;
      const page = hasMore ? rows.slice(0, limit) : rows;

      return {
        events: page.map(serializeEvent),
        nextCursor: hasMore ? page[page.length - 1]!.id.toString() : null,
      };
    },
  );
}
