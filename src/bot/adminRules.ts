import type { ContractConfig, LargeAmountAlert } from '../config/types.js';

/** Is this event one of the contract's configured "admin action" events
 * (role changes, pauses, treasury changes — whatever a given contract's config
 * flags, e.g. TPYStaking's AccessControl role events, not a generic Ownable
 * assumption)? */
export function isAdminEvent(eventName: string, contract: ContractConfig): boolean {
  return contract.adminEvents.includes(eventName);
}

/**
 * Does this decoded event trip one of the contract's large-amount alert rules?
 * `args` values are always decimal strings (see indexer/decode.ts's BigInt-safe
 * serialization) — never JS numbers, so the comparison is BigInt vs BigInt.
 */
export function matchLargeAmountAlert(
  eventName: string,
  args: Record<string, unknown>,
  contract: ContractConfig,
): LargeAmountAlert | null {
  for (const alert of contract.largeAmountAlerts) {
    if (alert.event !== eventName) continue;
    const raw = args[alert.argName];
    if (typeof raw !== 'string' || !/^\d+$/.test(raw)) continue;
    if (BigInt(raw) >= BigInt(alert.thresholdRaw)) return alert;
  }
  return null;
}
