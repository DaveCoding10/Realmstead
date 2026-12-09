import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative Pfade, damit das Spiel auch in Unterordnern und später in der App läuft
  base: './',
  server: { host: true },
  build: { target: 'es2020', chunkSizeWarningLimit: 900 },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
