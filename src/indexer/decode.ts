import { Interface, type JsonRpcProvider, type Log } from 'ethers';
import { loadAbi } from '../chain/loadAbi.js';
import { withRetry } from '../chain/retry.js';
import type { ContractConfig } from '../config/types.js';
import type { EventRow } from '../db/eventsRepo.js';

export interface ContractRuntime {
  config: ContractConfig;
  iface: Interface;
}

/** Builds one ethers Interface per contract, keyed by lowercased address for
 * case-insensitive lookup against log.address. */
export function buildContractRuntimes(contracts: ContractConfig[]): Map<string, ContractRuntime> {
  const runtimes = new Map<string, ContractRuntime>();
  for (const config of contracts) {
    runtimes.set(config.address.toLowerCase(), {
      config,
      iface: new Interface(loadAbi(config.abiFile)),
    });
  }
  return runtimes;
}

/** Recursively converts a decoded ethers Result (and any BigInts within it) into
 * a plain, JSON-safe value — BigInt has no JSON representation, so every amount
 * becomes a decimal string instead of silently losing precision as a number. */
function toJsonSafe(value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (value && typeof value === 'object') {
    // ethers' Result extends Array, so this check must come before the plain
    // Array.isArray check below — otherwise named fields (e.g. `pid`, `amount`)
    // are lost in favor of positional-only array output.
    const maybeResult = value as { toObject?: () => Record<string, unknown> };
    if (typeof maybeResult.toObject === 'function') {
      try {
        const obj = maybeResult.toObject();
        return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, toJsonSafe(v)]));
      } catch {
        // Unnamed tuple/array entries make toObject() throw — fall through and
        // serialize positionally instead.
      }
    }
    if (Array.isArray(value)) return value.map(toJsonSafe);
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, toJsonSafe(v)]),
    );
  }
  return value;
}

/** One eth_getBlock per *distinct* block number present in `logs`, batched
 * concurrently (ethers coalesces same-tick calls into one JSON-RPC batch) — see
 * PLAN.md's "backfill timestamp batching" note. Cost scales with how many blocks
 * actually contained a matching event, never with the size of the range scanned. */
export async function fetchBlockTimestamps(
  provider: JsonRpcProvider,
  logs: Log[],
): Promise<Map<number, Date>> {
  const uniqueBlockNumbers = [...new Set(logs.map((log) => log.blockNumber))];
  const timestamps = new Map<number, Date>();

  await Promise.all(
    uniqueBlockNumbers.map(async (blockNumber) => {
      const block = await withRetry(() => provider.getBlock(blockNumber));
      if (block) {
        timestamps.set(blockNumber, new Date(block.timestamp * 1000));
      }
    }),
  );

  return timestamps;
}

/**
 * Decodes raw logs into storable event rows, keeping only the events each
 * contract's config actually asks for (`events: '*'` or a named subset).
 * `timestamps` must already contain every block number present in `logs` — see
 * fetchBlockTimestamps.
 */
export function decodeLogs(
  logs: Log[],
  runtimes: Map<string, ContractRuntime>,
  chainId: bigint,
  timestamps: Map<number, Date>,
): EventRow[] {
  const rows: EventRow[] = [];

  for (const log of logs) {
    const runtime = runtimes.get(log.address.toLowerCase());
    if (!runtime) continue; // defensive: shouldn't happen given the address filter used to fetch these logs

    let parsed;
    try {
      parsed = runtime.iface.parseLog({ topics: [...log.topics], data: log.data });
    } catch {
      continue; // event not in this contract's ABI (e.g. an anonymous event)
    }
    if (!parsed) continue;

    const { events } = runtime.config;
    if (events !== '*' && !events.includes(parsed.name)) continue;

    const blockTimestamp = timestamps.get(log.blockNumber);
    if (!blockTimestamp) {
      throw new Error(
        `missing timestamp for block ${log.blockNumber} (event ${parsed.name}) — fetchBlockTimestamps must be called first`,
      );
    }

    rows.push({
      chainId,
      contractAddress: runtime.config.address,
      eventName: parsed.name,
      blockNumber: BigInt(log.blockNumber),
      blockHash: log.blockHash,
      blockTimestamp,
      txHash: log.transactionHash,
      logIndex: log.index,
      args: toJsonSafe(parsed.args) as EventRow['args'],
      rawTopics: [...log.topics],
      rawData: log.data,
    });
  }

  return rows;
}
