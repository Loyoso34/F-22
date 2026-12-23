// Bundle a TypeScript file with Rolldown (ships with Vite) and run it in Node.  usage: node tools/dev/run.mjs file.ts [args]
import { rolldown } from 'rolldown';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const b = await rolldown({ input: process.argv[2], platform: 'node', logLevel: 'warn' });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'raptor-'));
const f = path.join(dir, 'out.mjs');
await b.write({ file: f, format: 'es', codeSplitting: false });
await b.close();
process.argv.splice(1, 2, f);
try {
  await import(pathToFileURL(f));
} finally {
  fs.rmSync(dir, { recursive: true });
}
