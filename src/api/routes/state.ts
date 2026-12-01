import { getAddress } from 'ethers';
import type { FastifyInstance } from 'fastify';
import type { Prisma } from '@prisma/client';
import { getLatestSnapshot, getSnapshotHistory } from '../../db/snapshotsRepo.js';

interface StateParams {
  contractAddress: string;
}

interface StateQuery {
  chainId: string;
}

interface HistoryQuery extends StateQuery {
  limit?: string;
}

const paramsSchema = {
  type: 'object',
  properties: { contractAddress: { type: 'string', pattern: '^0x[a-fA-F0-9]{40}$' } },
  required: ['contractAddress'],
} as const;

const querySchema = {
  type: 'object',
  properties: { chainId: { type: 'string', pattern: '^[0-9]+$' } },
  required: ['chainId'],
  additionalProperties: false,
} as const;

const historyQuerySchema = {
  type: 'object',
  properties: {
    chainId: { type: 'string', pattern: '^[0-9]+$' },
    limit: { type: 'string', pattern: '^[0-9]+$' },
  },
  required: ['chainId'],
  additionalProperties: false,
} as const;

const MAX_HISTORY_LIMIT = 100;
const DEFAULT_HISTORY_LIMIT = 20;

function toChecksum(address: string): string {
  return getAddress(address.toLowerCase());
}

function serializeSnapshot(snapshot: {
  chainId: bigint;
  contractAddress: string;
  blockNumber: bigint;
  blockTimestamp: Date;
  data: Prisma.JsonValue;
}) {
  return {
    chainId: snapshot.chainId.toString(),
    contractAddress: snapshot.contractAddress,
    blockNumber: snapshot.blockNumber.toString(),
    blockTimestamp: snapshot.blockTimestamp.toISOString(),
    data: snapshot.data,
  };
}

/** GET /state/:contractAddress?chainId=1 — latest multicall snapshot.
 * GET /state/:contractAddress/history?chainId=1&limit=20 — recent snapshots. */
export function registerStateRoute(app: FastifyInstance): void {
  app.get<{ Params: StateParams; Querystring: StateQuery }>(
    '/state/:contractAddress',
    { schema: { params: paramsSchema, querystring: querySchema } },
    async (request, reply) => {
      const chainId = BigInt(request.query.chainId);
      const snapshot = await getLatestSnapshot(chainId, toChecksum(request.params.contractAddress));
      if (!snapshot) {
        reply.code(404);
        return { error: 'no snapshot recorded for this (chainId, contractAddress) yet' };
      }
      return serializeSnapshot(snapshot);
    },
  );

  app.get<{ Params: StateParams; Querystring: HistoryQuery }>(
    '/state/:contractAddress/history',
    { schema: { params: paramsSchema, querystring: historyQuerySchema } },
    async (request) => {
      const chainId = BigInt(request.query.chainId);
      const limit = Math.min(
        MAX_HISTORY_LIMIT,
        Math.max(1, Number(request.query.limit) || DEFAULT_HISTORY_LIMIT),
      );
      const snapshots = await getSnapshotHistory(
        chainId,
        toChecksum(request.params.contractAddress),
        limit,
      );
      return { snapshots: snapshots.map(serializeSnapshot) };
    },
  );
}
