// Compresses the built app's text files once, when the image is built, so the server
// (server/app.ts) sends <file>.br or <file>.gz to a browser that accepts them. Vercel
// compresses for us today; Google's load balancer does not.
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const TEXT = /\.(?:html|js|mjs|css|json|webmanifest|map|svg|txt|xml)$/i;

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)]);
}

const dir = process.argv[2] ?? 'dist';
let count = 0;
for (const file of files(dir)) {
  if (!TEXT.test(file) || statSync(file).size < 1024) continue;
  const body = readFileSync(file);
  writeFileSync(`${file}.br`, brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: body.length } }));
  writeFileSync(`${file}.gz`, gzipSync(body, { level: 9 }));
  count++;
}
console.log(`precompressed ${count} files in ${dir}`);
