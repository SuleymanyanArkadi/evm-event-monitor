import { type ChildProcess, spawn } from 'node:child_process';

export interface AnvilInstance {
  rpcUrl: string;
  stop: () => Promise<void>;
}

// Tried in order after MAINNET_RPC_URL. Found by hand: several "obvious" free
// endpoints don't actually work for anvil forking — drpc.org is usually fine
// but has intermittent "can't route your request to suitable provider"
// outages (hit repeatedly during development and once in CI); Blockscout's
// proxy rejects eth_getBalance at historical blocks (anvil needs that for
// genesis account setup); PublicNode and 1rpc.io gate/cap archive access
// behind a token or a tiny block-range limit. These two didn't, when tested
// against this repo's actual fork ranges — see README's "Notes from running
// this against a real chain".
const PUBLIC_FALLBACKS = [
  'https://eth.drpc.org',
  'https://rpc.mevblocker.io',
  'https://gateway.tenderly.co/public/mainnet',
];

// A fixed, moderately wide historical range every current fork test's block
// falls within — good enough to catch "rejects wide eth_getLogs ranges"
// providers before anvil startup, without coupling this health check to any
// one test file's specific fork block. The address filter matters, not just
// realism: querying this range with no address filter at all returns every
// contract's logs mainnet-wide and trips an unrelated "too many results"
// limit on some providers (found by hand) — a totally different constraint
// than the block-range width this check is actually trying to verify.
const HEALTH_CHECK_RANGE = {
  fromBlock: '0xfac40b',
  toBlock: '0xfacbda',
  address: '0x3eeEe941402D2455926c3230dc2F1626a9E50cdA',
};

// 5s was too aggressive: found by hand that tenderly's public gateway is
// genuinely slow (~8s) rather than actually unavailable, and a too-tight
// timeout here would misclassify "slow but working" as "down" and skip past
// a perfectly usable candidate.
const HEALTH_CHECK_TIMEOUT_MS = 12_000;

// Found the hard way: an unbounded fetch() here can hang well past vitest's
// default 30s beforeAll timeout when a candidate is unreachable rather than
// cleanly erroring (exactly what drpc.org was doing) — with no per-candidate
// timeout, checking 2-3 candidates could exhaust the whole hook budget before
// anvil even started. Each candidate gets a bounded window instead.
async function isHealthy(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'eth_getLogs',
        params: [HEALTH_CHECK_RANGE],
      }),
      signal: AbortSignal.timeout(HEALTH_CHECK_TIMEOUT_MS),
    });
    if (!res.ok) return false;
    const body = (await res.json()) as { result?: unknown; error?: unknown };
    return Array.isArray(body.result);
  } catch {
    return false;
  }
}

/** Resolves the RPC URL used to fork mainnet for integration tests:
 * MAINNET_RPC_URL if set (CI's primary path — set it to your own
 * Alchemy/Infura/etc. key for reliability), otherwise whichever of
 * PUBLIC_FALLBACKS answers a real eth_getLogs call over a wide range first.
 * Candidates are checked concurrently, not one at a time — with 2-3
 * candidates each allowed up to HEALTH_CHECK_TIMEOUT_MS, checking them in
 * series could take their sum before anvil even starts, which is exactly
 * what blew through this suite's beforeAll timeouts during development.
 * Throws if none respond, rather than handing anvil a URL that will just
 * fail its own fork setup with a much less obvious error. */
export async function resolveForkUrl(): Promise<string> {
  const configured = process.env.MAINNET_RPC_URL;
  if (configured) return configured;

  const checks = PUBLIC_FALLBACKS.map(async (candidate) => {
    if (await isHealthy(candidate)) return candidate;
    throw new Error(`unhealthy: ${candidate}`);
  });

  try {
    return await Promise.any(checks);
  } catch {
    throw new Error(
      `No MAINNET_RPC_URL set and none of the public fallbacks (${PUBLIC_FALLBACKS.join(', ')}) answered a real eth_getLogs call — set MAINNET_RPC_URL to a working RPC.`,
    );
  }
}

export async function startAnvil(opts: {
  port: number;
  forkBlockNumber: number;
  chainId?: number;
}): Promise<AnvilInstance> {
  const forkUrl = await resolveForkUrl();
  const args = [
    '--port',
    String(opts.port),
    '--fork-url',
    forkUrl,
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
