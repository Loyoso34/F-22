/**
 * Checks the production build in dist/: every file it refers to exists, nothing points outside its own folder
 * (GitHub Pages serves it below /<repository>/), and the CSS minifier has not produced invalid font shorthands.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

const root = join(import.meta.dirname, '../dist'),
  bad = [];
const walk = (d) =>
  readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
const all = walk(root),
  text = all.filter((f) => /\.(html|css|js|webmanifest)$/.test(f));
for (const f of text) {
  const s = readFileSync(f, 'utf8'),
    at = relative(root, f),
    need = (u, base) => {
      const p = u.split(/[?#]/)[0];
      if (p && !existsSync(join(base, p))) bad.push(`${at}: missing ${u}`);
    };
  if (/\.(html|css)$/.test(f)) {
    for (const m of s.matchAll(/(?:src|href)="([^"]+)"|url\(["']?([^"')]+)["']?\)/g)) {
      const u = m[1] ?? m[2];
      if (/^(https?:|data:|#|mailto:)/.test(u)) continue;
      if (u.startsWith('/')) bad.push(`${at}: absolute path ${u}`);
      else need(u, dirname(f));
    }
    for (const m of s.matchAll(/[;{ ]font:([^;}]*)/g))
      if (/(^|\s)\d+(\.\d+)?%\s/.test(m[1].split('px')[0])) bad.push(`${at}: invalid shorthand font:${m[1]}`);
  }
  if (f.endsWith('.webmanifest')) for (const i of JSON.parse(s).icons ?? []) need(i.src, dirname(f));
  if (f.endsWith('.js'))
    for (const m of s.matchAll(/["'`](\.\/)?(assets\/[\w./-]+\.(?:webp|png|glb|rdt|bin|json|woff2))["'`]/g))
      need(m[2], root);
}
const presets = readFileSync(join(root, '../src/app/presets.ts'), 'utf8').matchAll(/\bid: '(\w+)'/g);
for (const [, id] of presets)
  for (const n of [id, id + '-wide'])
    if (!existsSync(join(root, `assets/ui/presets/${n}.webp`))) bad.push(`missing preview picture ${n}`);
if (bad.length) {
  console.error(bad.join('\n'));
  process.exit(1);
}
console.log(`dist is complete: ${all.length} files, ${text.length} checked`);
