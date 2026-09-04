import type { InterfaceAbi } from 'ethers';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Resolved relative to this module's own location so it works identically from
// src/ (via tsx) and dist/ (via node) — both mirror src/abis at ../abis.
const ABIS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'abis');

const cache = new Map<string, InterfaceAbi>();

export function loadAbi(abiFile: string): InterfaceAbi {
  const cached = cache.get(abiFile);
  if (cached) return cached;

  const raw = readFileSync(path.join(ABIS_DIR, abiFile), 'utf8');
  const abi = JSON.parse(raw) as InterfaceAbi;
  cache.set(abiFile, abi);
  return abi;
}
