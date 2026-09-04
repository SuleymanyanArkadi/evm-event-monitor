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

const multicall3Abi = loadAbi('Multicall3.json');

/**
 * Thin wrapper around Multicall3's aggregate3, which — unlike the older
 * aggregate — takes an `allowFailure` flag per call. Each call is decoded
 * independently, so one contract read reverting (e.g. a removed pool id) doesn't
 * take down the rest of the batch; it just comes back as a `success: false` entry.
 */
export class MulticallClient {
  private readonly contract: Contract;

  constructor(provider: JsonRpcProvider, multicallAddress: string) {
    this.contract = new Contract(multicallAddress, multicall3Abi, provider);
  }

  async read(calls: MulticallCall[]): Promise<MulticallResult[]> {
    const interfaces = calls.map((c) => new Interface(c.abi));
    const call3s = calls.map((c, i) => ({
      target: c.target,
      allowFailure: true,
      callData: interfaces[i]!.encodeFunctionData(c.function, c.args ?? []),
    }));

    const raw = (await withRetry(() => this.contract.aggregate3!.staticCall(call3s))) as {
      success: boolean;
      returnData: string;
    }[];

    return calls.map((call, i) => {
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
  }
}
