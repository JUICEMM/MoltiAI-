import { defineConfig } from 'vitest/config';

// Unit tests only. Tests must never call live endpoints (no production smoke, render or dispatch).
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts', 'src/**/*.test.{ts,tsx}', 'services/**/*.test.ts', 'server/**/*.test.ts'],
    environment: 'node',
    restoreMocks: true,
  },
});
