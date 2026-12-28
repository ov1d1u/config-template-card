import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.ts'],
    clearMocks: true,
    // These packages rely on a bundler: a JSON import without an attribute, and directory imports.
    server: { deps: { inline: ['ha-nunjucks', 'ts-py-datetime'] } },
  },
});
