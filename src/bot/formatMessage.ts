import { formatUnits } from 'ethers';
import type { LargeAmountAlert } from '../config/types.js';

export interface FormattableEvent {
  eventName: string;
  blockNumber: bigint;
  txHash: string;
  args: unknown;
}

function argsLine(args: unknown): string {
  return typeof args === 'object' && args !== null ? JSON.stringify(args) : String(args);
}

export function formatEventMessage(event: FormattableEvent, contractLabel: string): string {
  return [
    `🔔 ${contractLabel}: ${event.eventName}`,
    `block ${event.blockNumber}`,
    `tx ${event.txHash}`,
    argsLine(event.args),
  ].join('\n');
}

export function formatAdminEventMessage(event: FormattableEvent, contractLabel: string): string {
  return [
    `🚨 Admin action on ${contractLabel}: ${event.eventName}`,
    `block ${event.blockNumber}`,
    `tx ${event.txHash}`,
    argsLine(event.args),
  ].join('\n');
}

/** `rawAmount` is the alert's argName value read straight out of the decoded
 * event args (a decimal string) — formatUnits does the BigInt-safe base-units ->
 * human-readable conversion, no float division anywhere in the path. */
export function formatLargeAmountMessage(
  event: FormattableEvent,
  contractLabel: string,
  alert: LargeAmountAlert,
  rawAmount: string,
): string {
  const human = formatUnits(BigInt(rawAmount), alert.decimals);
  return [
    `🐋 Large ${event.eventName} on ${contractLabel}`,
    `${human} ${alert.label}`,
    `block ${event.blockNumber}`,
    `tx ${event.txHash}`,
  ].join('\n');
}
