import { describe, expect, it } from 'vitest';
import { isAdminEvent, matchLargeAmountAlert } from '../../src/bot/adminRules.js';
import type { ContractConfig } from '../../src/config/types.js';

function contract(overrides: Partial<ContractConfig> = {}): ContractConfig {
  return {
    key: 'test-contract',
    chainId: 1,
    address: '0x1111111111111111111111111111111111111111',
    abiFile: 'TPYStaking.json',
    events: '*',
    adminEvents: ['RoleGranted', 'PausePool'],
    largeAmountAlerts: [
      { event: 'Unstake', argName: 'amount', thresholdRaw: '1000', decimals: 8, label: 'TPY' },
    ],
    stateReads: [],
    ...overrides,
  };
}

describe('isAdminEvent', () => {
  it("matches an event in the contract's adminEvents list", () => {
    expect(isAdminEvent('RoleGranted', contract())).toBe(true);
  });

  it('does not match an event outside the list', () => {
    expect(isAdminEvent('Stake', contract())).toBe(false);
  });
});

describe('matchLargeAmountAlert', () => {
  it('matches when the amount meets the threshold exactly', () => {
    const alert = matchLargeAmountAlert('Unstake', { amount: '1000' }, contract());
    expect(alert).not.toBeNull();
    expect(alert!.label).toBe('TPY');
  });

  it('matches when the amount exceeds the threshold', () => {
    const alert = matchLargeAmountAlert('Unstake', { amount: '999999999999999' }, contract());
    expect(alert).not.toBeNull();
  });

  it('does not match below the threshold', () => {
    expect(matchLargeAmountAlert('Unstake', { amount: '999' }, contract())).toBeNull();
  });

  it('does not match a different event name', () => {
    expect(matchLargeAmountAlert('Stake', { amount: '99999999' }, contract())).toBeNull();
  });

  it('does not match when the arg is missing or not a decimal string', () => {
    expect(matchLargeAmountAlert('Unstake', {}, contract())).toBeNull();
    expect(matchLargeAmountAlert('Unstake', { amount: 'not-a-number' }, contract())).toBeNull();
    expect(matchLargeAmountAlert('Unstake', { amount: '1.5' }, contract())).toBeNull();
  });

  it('returns null when the contract has no large-amount alerts configured', () => {
    expect(
      matchLargeAmountAlert(
        'Unstake',
        { amount: '999999999' },
        contract({ largeAmountAlerts: [] }),
      ),
    ).toBeNull();
  });

  it('handles very large real uint256 amounts correctly (no precision loss)', () => {
    const hugeThreshold = '115792089237316195423570985008687907853269984665640564039457';
    const c = contract({
      largeAmountAlerts: [
        {
          event: 'Unstake',
          argName: 'amount',
          thresholdRaw: hugeThreshold,
          decimals: 18,
          label: 'X',
        },
      ],
    });
    const oneMore = (BigInt(hugeThreshold) + 1n).toString();
    expect(matchLargeAmountAlert('Unstake', { amount: oneMore }, c)).not.toBeNull();
    expect(matchLargeAmountAlert('Unstake', { amount: hugeThreshold }, c)).not.toBeNull();
    const oneLess = (BigInt(hugeThreshold) - 1n).toString();
    expect(matchLargeAmountAlert('Unstake', { amount: oneLess }, c)).toBeNull();
  });
});
