import { Contract, Interface, type InterfaceAbi, type JsonRpcProvider } from 'ethers';
import { loadAbi } from './loadAbi.js';
import { withRetry } from './retry.js';

export interface MulticallCall {
  label: string;
  target: string;
  abi: InterfaceAbi;
  function: string;
  args?: unknown[];
}

export interface MulticallResult {
  label: string;
  success: boolean;
  value?: unknown;
  error?: string;
}

export interface MulticallReadResult {
  blockNumber: bigint;
  blockHash: string;
  results: MulticallResult[];
}

const multicall3Abi = loadAbi('Multicall3.json');

/**
 * Thin wrapper around Multicall3's tryBlockAndAggregate: like aggregate3, every
 * call is decoded independently (one contract read reverting — e.g. a removed
 * pool id — doesn't take down the rest of the batch), but it also returns the
 * exact block number/hash the reads were made at, atomically with the reads
 * themselves. That's what state_snapshots needs: a snapshot's block number has to
 * be the block the values actually came from, not a separately-fetched
 * getBlockNumber() that could race a new block landing in between.
 */
export class MulticallClient {
  private readonly contract: Contract;

  constructor(provider: JsonRpcProvider, multicallAddress: string) {
    this.contract = new Contract(multicallAddress, multicall3Abi, provider);
  }

  async read(calls: MulticallCall[]): Promise<MulticallReadResult> {
    const interfaces = calls.map((c) => new Interface(c.abi));
    const rawCalls = calls.map((c, i) => ({
      target: c.target,
      callData: interfaces[i]!.encodeFunctionData(c.function, c.args ?? []),
    }));

    const [blockNumber, blockHash, raw] = (await withRetry(() =>
      this.contract.tryBlockAndAggregate!.staticCall(false, rawCalls),
    )) as [bigint, string, { success: boolean; returnData: string }[]];

    const results = calls.map((call, i) => {
      const result = raw[i]!;
      if (!result.success) {
        return { label: call.label, success: false, error: 'call reverted' };
      }
      try {
        const decoded = interfaces[i]!.decodeFunctionResult(call.function, result.returnData);
        // A single return value unwraps to itself; multiple named outputs (e.g.
        // poolInfo's struct-shaped return) become a plain keyed object.
        const value = decoded.length === 1 ? decoded[0] : decoded.toObject();
        return { label: call.label, success: true, value };
      } catch (err) {
        return {
          label: call.label,
          success: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    });

    return { blockNumber, blockHash, results };
  }
}
