import { describe, expect, it, vi } from 'vitest';
import { FatalRpcError, RetryableRpcError } from '../../src/common/errors.js';
import { isRangeTooLargeError, withRetry } from '../../src/chain/retry.js';

function errorWithCode(code: string, message = 'boom') {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

describe('withRetry', () => {
  it('returns the result on first success without retrying', async () => {
    const fn = vi.fn().mockResolvedValue('ok');
    const result = await withRetry(fn, { baseDelayMs: 1, maxDelayMs: 2 });
    expect(result).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('retries retryable errors and eventually succeeds', async () => {
    const fn = vi
      .fn()
      .mockRejectedValueOnce(errorWithCode('TIMEOUT'))
      .mockRejectedValueOnce(errorWithCode('SERVER_ERROR'))
      .mockResolvedValue('ok');

    const result = await withRetry(fn, { baseDelayMs: 1, maxDelayMs: 2, maxAttempts: 5 });
    expect(result).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('retries on ECONNRESET-style node network errors', async () => {
    const fn = vi.fn().mockRejectedValueOnce(errorWithCode('ECONNRESET')).mockResolvedValue('ok');
    const result = await withRetry(fn, { baseDelayMs: 1, maxDelayMs: 2 });
    expect(result).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('retries on a 429 rate-limit HTTP status', async () => {
    const rateLimited = Object.assign(new Error('too many requests'), { status: 429 });
    const fn = vi.fn().mockRejectedValueOnce(rateLimited).mockResolvedValue('ok');
    const result = await withRetry(fn, { baseDelayMs: 1, maxDelayMs: 2 });
    expect(result).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('throws immediately on a fatal (non-retryable) error without retrying', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('invalid params'));
    await expect(withRetry(fn, { baseDelayMs: 1, maxDelayMs: 2 })).rejects.toThrow(FatalRpcError);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('gives up after maxAttempts and wraps the last error', async () => {
    const fn = vi.fn().mockRejectedValue(errorWithCode('TIMEOUT'));
    await expect(withRetry(fn, { baseDelayMs: 1, maxDelayMs: 2, maxAttempts: 3 })).rejects.toThrow(
      RetryableRpcError,
    );
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('surfaces a range-too-large error immediately, unwrapped, without retrying', async () => {
    const err = new Error('query returned more than 10000 results');
    const fn = vi.fn().mockRejectedValue(err);
    await expect(withRetry(fn, { baseDelayMs: 1, maxDelayMs: 2 })).rejects.toBe(err);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('isRangeTooLargeError', () => {
  it('matches common provider "range too large" message shapes', () => {
    expect(isRangeTooLargeError(new Error('query returned more than 10000 results'))).toBe(true);
    expect(isRangeTooLargeError(new Error('block range is too large'))).toBe(true);
    expect(isRangeTooLargeError(new Error('block range exceeds maximum'))).toBe(true);
    expect(isRangeTooLargeError(new Error('eth_getLogs range limit exceeded'))).toBe(true);
    // blastapi.io's actual free-tier message, found by running against it —
    // no "limit"/"exceeds"/"too large" wording at all, just a stated cap.
    expect(
      isRangeTooLargeError(
        new Error(
          'You can make eth_getLogs requests with up to a 10 block range. Based on your parameters, this block range should work: [0xfac40b, 0xfac414]',
        ),
      ),
    ).toBe(true);
  });

  it('matches the -32005 JSON-RPC error code convention', () => {
    const err = { info: { error: { code: -32005 } } };
    expect(isRangeTooLargeError(err)).toBe(true);
  });

  it('does not match unrelated errors', () => {
    expect(isRangeTooLargeError(new Error('invalid address'))).toBe(false);
  });
});

describe('isRangeTooLargeError: drpc free plan', () => {
  it('treats the free-plan range cap as "shrink the range", not as a transient error', () => {
    const err = new Error(
      'server response 400 Bad Request: "ranges over 100 blocks are not supported on free plan"',
    );
    expect(isRangeTooLargeError(err)).toBe(true);
  });
});
