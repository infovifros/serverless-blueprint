import {defineConfig} from 'vitest/config';

/** Integration tests against the local AWS Emulator. Run with `npm run test:integration`. */
export default defineConfig({
  test: {
    include: ['src/**/*.integration-spec.ts'],
    environment: 'node',
    testTimeout: 30000,
    // The files share the resources of one emulator.
    fileParallelism: false,
  },
});
