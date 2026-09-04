import type { JsonRpcProvider } from 'ethers';
import type { ContractConfig } from '../config/types.js';

/**
 * Resolves the block a contract was deployed at. Config-supplied `deployBlock` is
 * the primary path (see PLAN.md — taken from Etherscan, not guessed); this binary
 * search over eth_getCode is only the fallback for a contract configured without
 * one, e.g. someone adding a new contract without looking up its deploy block yet.
 */
export async function resolveDeployBlock(
  provider: JsonRpcProvider,
  contract: ContractConfig,
): Promise<bigint> {
  if (contract.deployBlock !== undefined) {
    return BigInt(contract.deployBlock);
  }

  const hasCodeAt = async (blockNumber: bigint): Promise<boolean> =>
    (await provider.getCode(contract.address, blockNumber)) !== '0x';

  let low = 0n;
  let high = BigInt(await provider.getBlockNumber());

  if (!(await hasCodeAt(high))) {
    throw new Error(
      `${contract.key} (${contract.address}) has no code at the current head on chain ${contract.chainId} — wrong network, or not deployed yet?`,
    );
  }

  while (low < high) {
    const mid = low + (high - low) / 2n;
    if (await hasCodeAt(mid)) {
      high = mid;
    } else {
      low = mid + 1n;
    }
  }

  return low;
}
