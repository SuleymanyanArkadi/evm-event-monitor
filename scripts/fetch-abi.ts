/**
 * Pulls a verified contract's ABI and writes it to src/abis/<name>.json.
 *
 * Primary source: Etherscan's V2 API (one key covers all its supported chains),
 * used when ETHERSCAN_API_KEY is set. Falls back to the equivalent Blockscout
 * public API (no key required) otherwise — that's how this repo's shipped ABIs
 * (TPYStaking, ERC20, Multicall3) were actually fetched.
 *
 * Usage:
 *   tsx scripts/fetch-abi.ts <name> <address> [chainId]
 *   npm run fetch-abi -- TPYStaking 0x3eeEe941402D2455926c3230dc2F1626a9E50cdA 1
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

const BLOCKSCOUT_HOSTS: Record<number, string> = {
  1: 'eth.blockscout.com',
  42161: 'arbitrum.blockscout.com',
};

async function fetchFromEtherscan(address: string, chainId: number, apiKey: string) {
  const url = `https://api.etherscan.io/v2/api?chainid=${chainId}&module=contract&action=getabi&address=${address}&apikey=${apiKey}`;
  const res = await fetch(url);
  const body = (await res.json()) as { status: string; result: string; message: string };
  if (body.status !== '1') {
    throw new Error(`Etherscan getabi failed: ${body.message} — ${body.result}`);
  }
  return JSON.parse(body.result);
}

async function fetchFromBlockscout(address: string, chainId: number) {
  const host = BLOCKSCOUT_HOSTS[chainId];
  if (!host) {
    throw new Error(`No Blockscout fallback host configured for chain ${chainId}`);
  }
  const url = `https://${host}/api/v2/smart-contracts/${address}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Blockscout lookup failed: HTTP ${res.status}`);
  }
  const body = (await res.json()) as { abi?: unknown; name?: string };
  if (!body.abi) {
    throw new Error(`Blockscout has no ABI on file for ${address} (not verified there?)`);
  }
  return body.abi;
}

async function main() {
  const [name, address, chainIdArg] = process.argv.slice(2);
  if (!name || !address) {
    console.error('Usage: tsx scripts/fetch-abi.ts <name> <address> [chainId=1]');
    process.exit(1);
  }
  const chainId = Number(chainIdArg ?? 1);
  const apiKey = process.env.ETHERSCAN_API_KEY;

  let abi: unknown;
  if (apiKey) {
    abi = await fetchFromEtherscan(address, chainId, apiKey);
  } else {
    console.warn('ETHERSCAN_API_KEY not set — falling back to Blockscout (no key required).');
    abi = await fetchFromBlockscout(address, chainId);
  }

  const outPath = path.join('src', 'abis', `${name}.json`);
  await writeFile(outPath, JSON.stringify(abi, null, 2) + '\n', 'utf8');
  console.log(`Wrote ${Array.isArray(abi) ? abi.length : '?'} ABI entries to ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
