import { FatalRpcError, RetryableRpcError } from '../common/errors.js';
import { logger } from '../common/logger.js';

export interface RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
}

const RETRYABLE_ETHERS_CODES = new Set([
  'TIMEOUT',
  'SERVER_ERROR',
  'NETWORK_ERROR',
  'UNKNOWN_ERROR',
]);
const RETRYABLE_NODE_CODES = new Set(['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'EAI_AGAIN']);
const RETRYABLE_HTTP_STATUS = new Set([429, 500, 502, 503, 504]);

const RANGE_TOO_LARGE_PATTERNS = [
  /query returned more than/i,
  /block range (is too large|exceeds)/i,
  /range.*limit/i,
  /more than \d+ results/i,
  /response size (exceeded|too large)/i,
  // e.g. blastapi: "You can make eth_getLogs requests with up to a 10 block
  // range." — found by actually hitting it: ethers wraps this as its generic
  // UNKNOWN_ERROR code, which withRetry otherwise treats as retryable, so
  // without this pattern the fetcher burned through 5 rounds of exponential
  // backoff on an identical, never-going-to-succeed request before finally
  // giving up, instead of shrinking the chunk immediately.
  /\d+[\s,]*block range/i,
  // drpc.org free plan: "ranges over 100 blocks are not supported on free plan",
  // returned as HTTP 400, which ethers reports as a retryable SERVER_ERROR.
  /ranges? over \d+ blocks/i,
];

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function statusCodeOf(err: unknown): number | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const info = (err as { info?: { error?: { code?: number } } }).info;
  return info?.error?.code;
}

/** True for provider responses indicating the requested block range is too wide for
 * one call — the signal AdaptiveRangeFetcher shrinks its chunk size on. This is a
 * distinct axis from retryable-vs-fatal: retrying the exact same range would just
 * fail again, so it's classified fatal for withRetry and handled one level up. */
export function isRangeTooLargeError(err: unknown): boolean {
  const message = messageOf(err);
  if (RANGE_TOO_LARGE_PATTERNS.some((re) => re.test(message))) return true;
  // -32005 is the de facto standard "limit exceeded" JSON-RPC error code used by
  // Alchemy, Infura, and most others for oversized eth_getLogs ranges.
  return statusCodeOf(err) === -32005;
}

function classify(err: unknown): 'retryable' | 'fatal' {
  if (isRangeTooLargeError(err)) return 'fatal'; // handled by the caller, not retried in place

  const code = (err as { code?: string })?.code;
  if (code && RETRYABLE_ETHERS_CODES.has(code)) return 'retryable';
  if (code && RETRYABLE_NODE_CODES.has(code)) return 'retryable';

  const status =
    (err as { status?: number })?.status ?? (err as { info?: { status?: number } })?.info?.status;
  if (status !== undefined && RETRYABLE_HTTP_STATUS.has(status)) return 'retryable';

  if (/rate limit/i.test(messageOf(err))) return 'retryable';

  return 'fatal';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Runs `fn`, retrying with exponential backoff + jitter on classified-retryable
 * errors (timeouts, rate limits, transient network/server errors). Anything else —
 * malformed requests, contract reverts on reads, oversized-range responses — fails
 * immediately: looping on those burns retry budget without ever succeeding.
 */
export async function withRetry<T>(fn: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const maxAttempts = opts.maxAttempts ?? 5;
  const baseDelayMs = opts.baseDelayMs ?? 500;
  const maxDelayMs = opts.maxDelayMs ?? 15_000;

  let attempt = 0;
  for (;;) {
    try {
      return await fn();
    } catch (err) {
      attempt += 1;
      const classification = classify(err);

      if (classification === 'fatal') {
        if (isRangeTooLargeError(err)) throw err; // let AdaptiveRangeFetcher see the original error
        throw new FatalRpcError(messageOf(err), err);
      }
      if (attempt >= maxAttempts) {
        throw new RetryableRpcError(`Exhausted ${maxAttempts} attempts: ${messageOf(err)}`, err);
      }

      const delay = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
      const jitteredDelay = delay * (0.5 + Math.random() * 0.5);
      logger.warn(
        { attempt, maxAttempts, delayMs: Math.round(jitteredDelay), error: messageOf(err) },
        'retrying after transient RPC error',
      );
      await sleep(jitteredDelay);
    }
  }
}
