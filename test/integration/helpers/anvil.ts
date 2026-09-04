import { type ChildProcess, spawn } from 'node:child_process';

export interface AnvilInstance {
  rpcUrl: string;
  stop: () => Promise<void>;
}

/** Resolves the RPC URL used to fork mainnet for integration tests: the
 * MAINNET_RPC_URL secret/env var if set, otherwise a public fallback — same
 * priority order CI uses (see PLAN.md's "CI RPC" testing-strategy note). */
export function resolveForkUrl(): string {
  return process.env.MAINNET_RPC_URL || 'https://eth.drpc.org';
}

export async function startAnvil(opts: {
  port: number;
  forkBlockNumber: number;
  chainId?: number;
}): Promise<AnvilInstance> {
  const args = [
    '--port',
    String(opts.port),
    '--fork-url',
    resolveForkUrl(),
    '--fork-block-number',
    String(opts.forkBlockNumber),
    '--chain-id',
    String(opts.chainId ?? 1),
    '--silent',
  ];

  const proc: ChildProcess = spawn('anvil', args, { stdio: 'ignore' });
  const rpcUrl = `http://127.0.0.1:${opts.port}`;

  await waitForRpc(rpcUrl);

  return {
    rpcUrl,
    stop: () =>
      new Promise<void>((resolve) => {
        proc.once('exit', () => resolve());
        proc.kill();
      }),
  };
}

async function waitForRpc(url: string, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;

  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
      });
      if (res.ok) return;
    } catch (err) {
      lastError = err;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error(
    `anvil at ${url} did not become ready within ${timeoutMs}ms: ${String(lastError)}`,
  );
}
