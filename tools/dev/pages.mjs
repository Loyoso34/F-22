/** Serves the production build the way GitHub Pages does: below a project path, plain files only. usage: node tools/dev/pages.mjs [port] [path] [directory] */
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
const port = +(process.argv[2] ?? 5180),
  base = process.argv[3] ?? '/F-22/',
  root = process.argv[4] ? join(process.argv[4], '/') : new URL('../../dist/', import.meta.url).pathname;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
};
createServer((q, r) => {
  const p = decodeURIComponent(new URL(q.url, 'http://x').pathname);
  if (!p.startsWith(base)) {
    r.writeHead(404).end();
    return;
  }
  let f = join(root, normalize(p.slice(base.length)));
  if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
  if (!f.startsWith(root) || !existsSync(f)) {
    r.writeHead(404).end('404');
    return;
  }
  r.writeHead(200, {
    'content-type': TYPES[extname(f)] ?? 'application/octet-stream',
    'content-length': statSync(f).size,
  });
  createReadStream(f).pipe(r);
}).listen(port, () => console.log(`http://localhost:${port}${base}`));
