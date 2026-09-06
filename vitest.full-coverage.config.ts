import { defineConfig } from 'vitest/config';

/**
 * Informational only — never gates CI, and the CI step running this is
 * `continue-on-error`. Runs unit + integration together and reports coverage
 * across the whole src/ tree, so the real number (unit tests alone cover a
 * deliberately narrow slice; most of the codebase is exercised by the
 * integration suite instead) is visible in the CI log rather than implied by
 * a scoped `include` list in vitest.config.ts. See docs/testing.md's "two
 * levels of testing" section.
 *
 * `enabled: true` is required here and easy to miss: unlike `npm run
 * test:coverage`, this config isn't invoked with a `--coverage` CLI flag, and
 * a `coverage` block in config does nothing on its own without either that
 * flag or this option — found by hand after a long detour chasing what looked
 * like a `reportOnFailure`/parallelism bug that turned out to be coverage
 * never having been enabled at all.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/unit/**/*.test.ts', 'test/integration/**/*.test.ts'],
    // Integration files share one physical Postgres via a TRUNCATE-based
    // resetDb() — same reason vitest.integration.config.ts disables this.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
    coverage: {
      provider: 'v8',
      enabled: true,
      reporter: ['text'],
      include: ['src/**/*.ts'],
      reportOnFailure: true,
      // Deliberately no `thresholds` — this run never fails the build.
    },
  },
});
