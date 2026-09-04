import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/integration/**/*.test.ts'],
    // Integration test files share one physical Postgres database and drive real
    // anvil instances — running them in parallel workers lets one file's
    // resetDb() truncate rows another file's test is mid-way through asserting
    // on. Sequential execution trades some wall-clock time for correctness here.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
