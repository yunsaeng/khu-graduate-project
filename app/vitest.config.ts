import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/setup.ts'],
    fileParallelism: false,
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      include: ['src/auth/**', 'src/blog/sanitize.ts', 'src/users/**'],
      thresholds: { lines: 80 },
    },
  },
});
