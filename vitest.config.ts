import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/unit/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      // Scoped to the modules that are actually meant to be unit-tested: pure or
      // mockable-provider logic (chunking, retry classification, deploy-block
      // search, reorg walk-back, event decoding, bot alert rules/formatting).
      // Everything else — DB repos, API routes, bot commands, the sync/snapshot
      // loops' orchestration, entrypoints — is deliberately covered by the
      // integration suite against a real DB/anvil instead (see docs/testing.md's testing
      // strategy). Including those here would either force testing them twice
      // or silently lower the bar with directory-wide excludes; scoping the
      // *include* list keeps the 80% gate meaningful for what it actually gates.
      include: [
        'src/chain/retry.ts',
        'src/chain/rangeFetcher.ts',
        'src/chain/deployBlock.ts',
        'src/chain/loadAbi.ts',
        'src/indexer/decode.ts',
        'src/indexer/reorg.ts',
        'src/bot/adminRules.ts',
        'src/bot/formatMessage.ts',
        'src/common/json.ts',
      ],
      thresholds: {
        lines: 80,
        functions: 80,
        branches: 80,
        statements: 80,
      },
    },
  },
});
