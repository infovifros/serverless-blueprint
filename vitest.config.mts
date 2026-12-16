import {defineConfig} from 'vitest/config';

/** Unit tests: no Docker, no network. Run with `npm test`, or `npm run test:watch` while you work. */
export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.spec.ts', 'src/**/*.integration-spec.ts', 'src/shared/testing/**'],
      thresholds: {lines: 95, functions: 95, statements: 95, branches: 95},
    },
  },
});
