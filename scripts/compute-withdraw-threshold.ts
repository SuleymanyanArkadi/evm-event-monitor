/**
 * One-off analysis script: decodes every historical `Unstake` event for TPYStaking
 * and prints percentiles of the withdrawn amount. Its output (the 95th percentile)
 * is what contracts.example.ts ships as the default `largeAmountAlerts` threshold —
 * see the comment there for the exact run this produced.
 *
 * This is deliberately a simple, direct getLogs loop rather than reusing the
 * indexer's AdaptiveRangeFetcher/retry machinery: it's a manual, one-time analysis
 * tool run against a single contract's full history, not a long-running service —
 * pulling in that machinery here would be exactly the kind of premature abstraction
 * PLAN.md argues against.
 *
 * Usage: MAINNET_RPC_URL=... tsx scripts/compute-withdraw-threshold.ts
 */
import 'dotenv/config';
import { Contract, JsonRpcProvider } from 'ethers';
import { readFile } from 'node:fs/promises';

const TPYSTAKING_ADDRESS = '0x3eeEe941402D2455926c3230dc2F1626a9E50cdA';
const DEPLOY_BLOCK = 16434187;
// 10,000 rather than something larger: several free-tier RPC plans (e.g. drpc.org)
// reject eth_getLogs ranges wider than this, and this script only runs
// occasionally by hand — there's no reason to risk a provider-specific failure
// to save a few requests.
const CHUNK_SIZE = 10_000;

function percentile(sorted: bigint[], p: number): bigint {
  const idx = Math.min(sorted.length - 1, Math.round((p / 100) * (sorted.length - 1)));
  return sorted[idx]!;
}

async function main() {
  const rpcUrl = process.env.MAINNET_RPC_URL;
  if (!rpcUrl) {
    throw new Error('Set MAINNET_RPC_URL to run this analysis.');
  }

  const abi = JSON.parse(await readFile('src/abis/TPYStaking.json', 'utf8'));
  const provider = new JsonRpcProvider(rpcUrl);
  const contract = new Contract(TPYSTAKING_ADDRESS, abi, provider);

  const head = await provider.getBlockNumber();
  const amounts: bigint[] = [];

  for (let from = DEPLOY_BLOCK; from <= head; from += CHUNK_SIZE) {
    const to = Math.min(from + CHUNK_SIZE - 1, head);
    const logs = await contract.queryFilter(contract.filters.Unstake!(), from, to);
    for (const log of logs) {
      if ('args' in log) {
        amounts.push(log.args.amount as bigint);
      }
    }
    process.stderr.write(`scanned ${from}-${to} (head ${head}), ${amounts.length} events so far\r`);
  }

  amounts.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const decimals = 8; // TPY.decimals()

  console.log(`\ntotal Unstake events: ${amounts.length}`);
  for (const p of [50, 90, 95, 99]) {
    const raw = percentile(amounts, p);
    console.log(`p${p}: ${raw.toString()} raw (${Number(raw) / 10 ** decimals} TPY)`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
