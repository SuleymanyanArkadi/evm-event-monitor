import { getAddress } from 'ethers';
import { chains } from './chains.js';
import { contracts as rawContracts } from './contracts.example.js';
import type { ChainConfig, ContractConfig } from './types.js';

// Stored rows and API filters compare addresses as exact strings, so every address
// is converted to its checksum form once, here. getAddress also rejects typos in a
// mixed-case address.
const contracts: ContractConfig[] = rawContracts.map((c) => ({
  ...c,
  address: getAddress(c.address),
}));

function validate(): void {
  const chainIds = new Set(chains.map((c) => c.chainId));
  const seenKeys = new Set<string>();

  for (const contract of contracts) {
    if (!chainIds.has(contract.chainId)) {
      throw new Error(
        `contracts.example.ts: contract "${contract.key}" references unknown chainId ${contract.chainId}`,
      );
    }
    if (seenKeys.has(contract.key)) {
      throw new Error(`contracts.example.ts: duplicate contract key "${contract.key}"`);
    }
    seenKeys.add(contract.key);
  }
}

validate();

export { chains, contracts };
export type { ChainConfig, ContractConfig };

export function getChain(chainId: number): ChainConfig {
  const chain = chains.find((c) => c.chainId === chainId);
  if (!chain) {
    throw new Error(`No chain configured for chainId ${chainId}`);
  }
  return chain;
}

export function getContractsForChain(chainId: number): ContractConfig[] {
  return contracts.filter((c) => c.chainId === chainId);
}
