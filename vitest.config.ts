import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    // Node 18+ has fetch/Headers/Response/FormData built in, same as the runtime users get.
    environment: 'node',
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      exclude: [
        'node_modules/',
        'dist/',
        '**/*.config.*',
        '**/types/',
      ],
    },
  },
});
