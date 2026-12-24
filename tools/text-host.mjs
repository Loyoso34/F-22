/**
 * A copy of the production bundle for hosts that serve only text, scripts, pictures and fonts, such as a page on claude.ai.
 * Binary data files become base64 text; a script in index.html turns them back into bytes while they arrive, so the
 * simulator itself and its loading progress stay as they are. GitHub Pages does not need this.
 * Usage: npm run build && node tools/text-host.mjs dist <outDir>
 */
import { cpSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [dist, out] = process.argv.slice(2);
if (!dist || !out) throw new Error('usage: node tools/text-host.mjs <dist> <outDir>');
rmSync(out, { recursive: true, force: true });
cpSync(dist, out, { recursive: true });

const BINARY = /\.(rdt|glb|bin)$/;
const files = readdirSync(out, { recursive: true }).filter((f) => BINARY.test(f));
for (const f of files) {
  writeFileSync(join(out, f + '.txt'), readFileSync(join(out, f)).toString('base64'));
  rmSync(join(out, f));
}
rmSync(join(out, 'app.webmanifest'), { force: true });

/** Runs in the page, before the simulator. Must not refer to anything outside itself. */
function patchFetch(binary) {
  const plain = window.fetch.bind(window);
  const bytes = (s) =>
    Uint8Array.fromBase64 ? Uint8Array.fromBase64(s) : Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  window.fetch = async (url, options) => {
    const u = String(url?.url ?? url);
    if (!binary.test(u)) return plain(url, options);
    const r = await plain(u + '.txt', options);
    if (!r.ok) return r;
    if (!r.body) return new Response(bytes(await r.text()));
    const source = r.body.getReader(),
      decode = new TextDecoder();
    let rest = '';
    return new Response(
      new ReadableStream({
        async pull(c) {
          for (;;) {
            const { done, value } = await source.read();
            if (!done) rest += decode.decode(value, { stream: true });
            const n = done ? rest.length : rest.length - (rest.length % 4); // four letters are three bytes
            if (n) c.enqueue(bytes(rest.slice(0, n)));
            rest = rest.slice(n);
            if (done) return c.close();
            if (n) return;
          }
        },
      }),
    );
  };
}

const about =
  'PROJECT RAPTOR: a flight simulator of the F-22A Raptor for a phone held sideways, played with both thumbs: throttle on ' +
  'the left, stick on the right. Thirteen flights over one large fictional world with a coastal city, islands, mountains, ' +
  'canyons and desert; nine cameras, a full cockpit, day and night, weather, replay. English and Turkish. A flight sim game.';
const title = '<title>PROJECT RAPTOR</title>',
  page = readFileSync(join(out, 'index.html'), 'utf8');
if (page.split(title).length !== 2) throw new Error('index.html: title not found');
writeFileSync(
  join(out, 'index.html'),
  page.replace(/\s*<link rel="manifest"[^>]*>/, '').replace(
    title,
    () => `${title}
    <meta name="claude:search" content="${about}" />
    <script>
      (${patchFetch})(${BINARY});
    </script>`,
  ),
);
console.log(`${files.length} data files as text in ${out}`);
