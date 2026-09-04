import { contracts } from '../config/index.js';
import type { ContractConfig } from '../config/types.js';

export function findContractByKey(key: string): ContractConfig | undefined {
  return contracts.find((c) => c.key === key);
}

export function findContractByChainAndAddress(
  chainId: bigint,
  address: string,
): ContractConfig | undefined {
  return contracts.find(
    (c) => BigInt(c.chainId) === chainId && c.address.toLowerCase() === address.toLowerCase(),
  );
}

export function listContractKeys(): string[] {
  return contracts.map((c) => c.key);
}
