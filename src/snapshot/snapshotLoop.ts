import type { Prisma } from '@prisma/client';
import type { JsonRpcProvider } from 'ethers';
import { loadAbi } from '../chain/loadAbi.js';
import { MulticallClient, type MulticallCall } from '../chain/multicall.js';
import { childLogger } from '../common/logger.js';
import { toJsonSafe } from '../common/json.js';
import type { ChainConfig, ContractConfig } from '../config/types.js';
import { insertSnapshot } from '../db/snapshotsRepo.js';

const MULTICALL_TIMESTAMP_LABEL = '__blockTimestamp';
const multicall3Abi = loadAbi('Multicall3.json');

/**
 * One instance per chain. `tick()` snapshots every configured contract that has
 * `stateReads` — TPYStaking's totalStakes/referrerReward/per-pool poolInfo, in the
 * shipped example; a contract with an empty `stateReads` (like the TPY token
 * example entry) is skipped entirely, not snapshotted with an empty payload.
 *
 * Each contract's reads plus a `getCurrentBlockTimestamp()` self-call go through
 * Multicall3's tryBlockAndAggregate in one batch, so the recorded block
 * number/hash/timestamp are exactly the block the values came from — not a
 * separately-fetched head that could have moved on in between.
 */
export class SnapshotLoop {
  private readonly multicall: MulticallClient;
  private readonly log: ReturnType<typeof childLogger>;

  constructor(
    private readonly chain: ChainConfig,
    private readonly contracts: ContractConfig[],
    provider: JsonRpcProvider,
  ) {
    this.multicall = new MulticallClient(provider, chain.multicallAddress);
    this.log = childLogger({ module: 'snapshotLoop', chainId: chain.chainId });
  }

  async tick(): Promise<void> {
    const targets = this.contracts.filter((c) => c.stateReads.length > 0);
    await Promise.all(targets.map((contract) => this.snapshotContract(contract)));
  }

  private async snapshotContract(contract: ContractConfig): Promise<void> {
    const abi = loadAbi(contract.abiFile);
    const calls: MulticallCall[] = [
      {
        label: MULTICALL_TIMESTAMP_LABEL,
        target: this.chain.multicallAddress,
        abi: multicall3Abi,
        function: 'getCurrentBlockTimestamp',
      },
      ...contract.stateReads.map((read): MulticallCall => ({
        label: read.label,
        target: contract.address,
        abi,
        function: read.function,
        ...(read.args ? { args: read.args } : {}),
      })),
    ];

    const { blockNumber, results } = await this.multicall.read(calls);

    const timestampResult = results.find((r) => r.label === MULTICALL_TIMESTAMP_LABEL);
    if (!timestampResult?.success) {
      this.log.error(
        { contract: contract.key },
        'snapshot skipped: getCurrentBlockTimestamp failed',
      );
      return;
    }
    // Unix seconds — always well within Number's safe range, unlike token amounts.
    const blockTimestamp = new Date(Number(timestampResult.value) * 1000);

    const data: Record<string, unknown> = {};
    for (const result of results) {
      if (result.label === MULTICALL_TIMESTAMP_LABEL) continue;
      data[result.label] = result.success ? toJsonSafe(result.value) : { error: result.error };
    }

    await insertSnapshot({
      chainId: BigInt(this.chain.chainId),
      contractAddress: contract.address,
      blockNumber,
      blockTimestamp,
      data: data as Prisma.InputJsonValue,
    });

    this.log.info(
      { contract: contract.key, blockNumber: blockNumber.toString() },
      'state snapshot recorded',
    );
  }
}
