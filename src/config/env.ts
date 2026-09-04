import 'dotenv/config';

/**
 * Every entrypoint (indexer/api/bot) reads from this one object, but each only
 * requires the subset it actually needs — see requireEnv() below. Nothing here
 * throws just from being imported.
 */
export const env = {
  DATABASE_URL: process.env.DATABASE_URL,
  MAINNET_RPC_URL: process.env.MAINNET_RPC_URL,
  ARBITRUM_RPC_URL: process.env.ARBITRUM_RPC_URL,
  ARBITRUM_STAKING_ADDRESS: process.env.ARBITRUM_STAKING_ADDRESS,
  TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN,
  ETHERSCAN_API_KEY: process.env.ETHERSCAN_API_KEY,
  API_PORT: process.env.API_PORT ?? '3000',
  API_HOST: process.env.API_HOST ?? '0.0.0.0',
  LOG_LEVEL: process.env.LOG_LEVEL ?? 'info',
} as const;

export type EnvKey = keyof typeof env;

/**
 * Fails fast with a single readable error naming every missing var, instead of an
 * entrypoint limping along and failing confusingly three layers deep later.
 */
export function requireEnv(keys: EnvKey[]): void {
  const missing = keys.filter((key) => !env[key]);
  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variable(s): ${missing.join(', ')}. Check .env against .env.example.`,
    );
  }
}
