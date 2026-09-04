import type { JsonRpcProvider } from 'ethers';
import { describe, expect, it, vi } from 'vitest';
import { resolveDeployBlock } from '../../src/chain/deployBlock.js';
import type { ContractConfig } from '../../src/config/types.js';

function contractConfig(overrides: Partial<ContractConfig> = {}): ContractConfig {
  return {
    key: 'test',
    chainId: 1,
    address: '0x1111111111111111111111111111111111111111',
    abiFile: 'TPYStaking.json',
    events: '*',
    adminEvents: [],
    largeAmountAlerts: [],
    stateReads: [],
    ...overrides,
  };
}

function fakeProvider(deployedAtBlock: number, headBlock: number) {
  const getCode = vi.fn(async (_address: string, blockTag: number) =>
    blockTag >= deployedAtBlock ? '0x600160005260206000f3' : '0x',
  );
  const getBlockNumber = vi.fn(async () => headBlock);
  return { getCode, getBlockNumber } as unknown as JsonRpcProvider;
}

describe('resolveDeployBlock', () => {
  it('returns the configured deployBlock without any RPC calls when set', async () => {
    const provider = fakeProvider(100, 1000);
    const block = await resolveDeployBlock(provider, contractConfig({ deployBlock: 42 }));
    expect(block).toBe(42n);
    expect(provider.getCode).not.toHaveBeenCalled();
  });

  it('binary-searches eth_getCode to find the deploy block when none is configured', async () => {
    const provider = fakeProvider(12_345, 20_000);
    const block = await resolveDeployBlock(provider, contractConfig());
    expect(block).toBe(12_345n);
  });

  it('finds a deploy block right at the current head', async () => {
    const provider = fakeProvider(1000, 1000);
    const block = await resolveDeployBlock(provider, contractConfig());
    expect(block).toBe(1000n);
  });

  it('finds block 0 for a contract deployed in the genesis block', async () => {
    const provider = fakeProvider(0, 500);
    const block = await resolveDeployBlock(provider, contractConfig());
    expect(block).toBe(0n);
  });

  it('throws if the contract has no code even at the current head (wrong network / not deployed)', async () => {
    const provider = fakeProvider(Number.MAX_SAFE_INTEGER, 1000); // never deployed within range
    await expect(resolveDeployBlock(provider, contractConfig())).rejects.toThrow(/no code/);
  });
});
