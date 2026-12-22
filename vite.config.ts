import { defineConfig } from 'vite';

// Relative base: the build works from any GitHub Pages sub-path without configuration.
export default defineConfig({
  base: './',
  build: {
    target: 'safari26',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1600,
    sourcemap: false,
  },
  worker: { format: 'es' },
  server: { host: true },
});
