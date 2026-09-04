/** An RPC call failed in a way that's worth retrying (timeout, rate limit, transient
 * network/server error). Thrown by chain/retry.ts's error classifier. */
export class RetryableRpcError extends Error {
  constructor(
    message: string,
    readonly cause: unknown,
  ) {
    super(message);
    this.name = 'RetryableRpcError';
  }
}

/** An RPC call failed in a way retrying won't fix (bad params, contract revert on a
 * read). Surfaced immediately instead of burning through retry budget. */
export class FatalRpcError extends Error {
  constructor(
    message: string,
    readonly cause: unknown,
  ) {
    super(message);
    this.name = 'FatalRpcError';
  }
}

/** Raised internally when the sync loop detects a reorg (a fetched block's
 * parentHash doesn't match the stored hash of its predecessor). */
export class ReorgDetectedError extends Error {
  constructor(
    readonly chainId: number,
    readonly atBlock: bigint,
  ) {
    super(`Reorg detected on chain ${chainId} at block ${atBlock}`);
    this.name = 'ReorgDetectedError';
  }
}
