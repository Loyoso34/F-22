import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { defineConfig } from 'vitest/config';

/** Byte sizes of everything loaded at start, so the loading bar can report true progress. */
const root = join(import.meta.dirname, 'public/assets');
const files = (d: string): string[] =>
  readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(d, e.name)) : [join(d, e.name)],
  );
const sizes = Object.fromEntries(
  files(root)
    .filter((f) => /\.(glb|rdt|bin|json)$/.test(f))
    .map((f) => [relative(root, f).replaceAll('\\', '/'), statSync(f).size]),
);

// Relative base: the build works from any GitHub Pages sub-path without configuration.
export default defineConfig({
  base: './',
  define: { __ASSET_SIZES__: JSON.stringify(sizes) },
  build: {
    target: 'safari26',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1600,
    sourcemap: false,
  },
  worker: { format: 'es' },
  server: { host: true },
  // the world tests build whole districts; the usual 5 s are too tight on a busy build machine
  test: { testTimeout: 60000 },
});
