import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: { include: ['packages/*/test/**/*.test.{ts,tsx}'], testTimeout: 60_000, hookTimeout: 60_000, setupFiles: ['scripts/test/loopback.ts'], passWithNoTests: true },
});
