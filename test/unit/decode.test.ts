import { Interface, type JsonRpcProvider, type Log } from 'ethers';
import { describe, expect, it, vi } from 'vitest';
import { loadAbi } from '../../src/chain/loadAbi.js';
import {
  buildContractRuntimes,
  decodeLogs,
  fetchBlockTimestamps,
} from '../../src/indexer/decode.js';
import type { ContractConfig } from '../../src/config/types.js';

const STAKING_ADDRESS = '0x3eeEe941402D2455926c3230dc2F1626a9E50cdA';
const abi = loadAbi('TPYStaking.json');
const iface = new Interface(abi);

function makeLog(eventName: string, values: unknown[], overrides: Partial<Log> = {}): Log {
  const { data, topics } = iface.encodeEventLog(eventName, values);
  return {
    address: STAKING_ADDRESS,
    topics: [...topics],
    data,
    blockNumber: 16_461_495,
    blockHash: '0xblock1',
    transactionHash: '0xtx1',
    index: 0,
    ...overrides,
  } as Log;
}

function contractConfig(events: ContractConfig['events']): ContractConfig {
  return {
    key: 'tpy-staking',
    chainId: 1,
    address: STAKING_ADDRESS,
    abiFile: 'TPYStaking.json',
    deployBlock: 16_434_187,
    events,
    adminEvents: [],
    largeAmountAlerts: [],
    stateReads: [],
  };
}

describe('decodeLogs', () => {
  it('decodes a recognized event and serializes BigInt args to strings', () => {
    const runtimes = buildContractRuntimes([contractConfig(['Unstake'])]);
    const log = makeLog('Unstake', [
      '0x1111111111111111111111111111111111111111',
      0n,
      5_000_000_000n,
    ]);
    const timestamps = new Map([[log.blockNumber, new Date('2023-01-18T00:00:00Z')]]);

    const rows = decodeLogs([log], runtimes, 1n, timestamps);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      eventName: 'Unstake',
      chainId: 1n,
      contractAddress: STAKING_ADDRESS,
      blockNumber: 16_461_495n,
      txHash: '0xtx1',
    });
    const args = rows[0]!.args as { pid: string; amount: string };
    expect(args.pid).toBe('0');
    expect(args.amount).toBe('5000000000');
  });

  it("drops events not in the contract config's allow-list", () => {
    const runtimes = buildContractRuntimes([contractConfig(['Stake'])]); // Unstake not included
    const log = makeLog('Unstake', ['0x1111111111111111111111111111111111111111', 0n, 1n]);
    const timestamps = new Map([[log.blockNumber, new Date()]]);

    const rows = decodeLogs([log], runtimes, 1n, timestamps);

    expect(rows).toHaveLength(0);
  });

  it("keeps every event when a contract is configured with events: '*'", () => {
    const runtimes = buildContractRuntimes([contractConfig('*')]);
    const log = makeLog('NewTreasury', ['0x2222222222222222222222222222222222222222']);
    const timestamps = new Map([[log.blockNumber, new Date()]]);

    const rows = decodeLogs([log], runtimes, 1n, timestamps);

    expect(rows).toHaveLength(1);
    expect(rows[0]!.eventName).toBe('NewTreasury');
  });

  it('throws if a block timestamp was not pre-fetched', () => {
    const runtimes = buildContractRuntimes([contractConfig('*')]);
    const log = makeLog('Unstake', ['0x1111111111111111111111111111111111111111', 0n, 1n]);

    expect(() => decodeLogs([log], runtimes, 1n, new Map())).toThrow(/missing timestamp/);
  });

  it('ignores logs from addresses with no configured runtime', () => {
    const runtimes = buildContractRuntimes([contractConfig('*')]);
    const log = makeLog('Unstake', ['0x1111111111111111111111111111111111111111', 0n, 1n], {
      address: '0x0000000000000000000000000000000000dead',
    });
    const timestamps = new Map([[log.blockNumber, new Date()]]);

    expect(decodeLogs([log], runtimes, 1n, timestamps)).toHaveLength(0);
  });
});

describe('fetchBlockTimestamps', () => {
  it('fetches each distinct block number exactly once', async () => {
    const getBlock = vi.fn(async (blockNumber: number) => ({
      timestamp: 1_674_000_000 + blockNumber,
    }));
    const provider = { getBlock } as unknown as JsonRpcProvider;

    const logs = [
      makeLog('Stake', ['0x3333333333333333333333333333333333333333', 0n, 1n], {
        blockNumber: 100,
      }),
      makeLog('Stake', ['0x4444444444444444444444444444444444444444', 0n, 2n], {
        blockNumber: 100,
      }),
      makeLog('Unstake', ['0x5555555555555555555555555555555555555555', 0n, 3n], {
        blockNumber: 101,
      }),
    ];

    const timestamps = await fetchBlockTimestamps(provider, logs);

    expect(getBlock).toHaveBeenCalledTimes(2);
    expect(timestamps.get(100)).toEqual(new Date((1_674_000_000 + 100) * 1000));
    expect(timestamps.get(101)).toEqual(new Date((1_674_000_000 + 101) * 1000));
  });
});
