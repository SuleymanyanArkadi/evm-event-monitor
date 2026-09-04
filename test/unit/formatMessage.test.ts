import { describe, expect, it } from 'vitest';
import {
  formatAdminEventMessage,
  formatEventMessage,
  formatLargeAmountMessage,
} from '../../src/bot/formatMessage.js';
import type { LargeAmountAlert } from '../../src/config/types.js';

const event = {
  eventName: 'Unstake',
  blockNumber: 16_461_495n,
  txHash: '0x9b952bababd37339bc53d25ea784b4b12f844635d5f9fd0f605154efcf24ae01',
  args: { user: '0xb5a386058a085B43E8b0A19ED5A3068A3FC0685a', pid: '0', amount: '5000000000' },
};

describe('formatEventMessage', () => {
  it('includes the contract label, event name, block, tx, and args', () => {
    const text = formatEventMessage(event, 'tpy-staking');
    expect(text).toContain('tpy-staking');
    expect(text).toContain('Unstake');
    expect(text).toContain('16461495');
    expect(text).toContain(event.txHash);
    expect(text).toContain('5000000000');
  });
});

describe('formatAdminEventMessage', () => {
  it('is visually distinct from a regular event message', () => {
    const admin = formatAdminEventMessage(event, 'tpy-staking');
    const regular = formatEventMessage(event, 'tpy-staking');
    expect(admin).not.toBe(regular);
    expect(admin).toMatch(/admin/i);
  });
});

describe('formatLargeAmountMessage', () => {
  it('renders the raw base-unit amount as a real human-readable value via formatUnits', () => {
    const alert: LargeAmountAlert = {
      event: 'Unstake',
      argName: 'amount',
      thresholdRaw: '12815459641543',
      decimals: 8,
      label: 'TPY',
    };
    const text = formatLargeAmountMessage(event, 'tpy-staking', alert, '12815459641543');
    // 12815459641543 raw / 1e8 = 128154.59641543
    expect(text).toContain('128154.59641543');
    expect(text).toContain('TPY');
  });

  it('does not lose precision for amounts near the top of uint256', () => {
    const alert: LargeAmountAlert = {
      event: 'Unstake',
      argName: 'amount',
      thresholdRaw: '0',
      decimals: 18,
      label: 'X',
    };
    const huge = '123456789012345678901234567890';
    const text = formatLargeAmountMessage(event, 'label', alert, huge);
    expect(text).toContain('123456789012.34567890123456789');
  });
});
