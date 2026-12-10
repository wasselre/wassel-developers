// Local results screen for the AI lab. Read-only; serves D:/wassel-dammam/ai-lab-out.
import { createServer } from 'node:http';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listReplays } from './harness/replay-summary.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = process.env.AI_LAB_OUT || 'D:/wassel-dammam/ai-lab-out';
const portArg = process.argv.indexOf('--port');
const PORT = Number(portArg > 0 ? process.argv[portArg + 1] : process.env.PORT || 5240);

function runs() {
  const list = [];
  for (const tag of readdirSync(OUT)) {
    const dir = join(OUT, tag);
    if (!statSync(dir).isDirectory() || tag === 'harness' || tag === 'replay') continue;
    // Only the model-comparison runs (lab.mjs: long-… / single-…); other folders hold catalogues and real records.
    for (const f of readdirSync(dir).filter((x) => /^(long|single)-.+\.json$/.test(x))) {
      const j = JSON.parse(readFileSync(join(dir, f), 'utf8'));
      const { conversations, ...summary } = j;
      list.push({ ...summary, file: `${tag}/${f}`, mtime: statSync(join(dir, f)).mtimeMs });
    }
  }
  return list.sort((a, b) => b.mtime - a.mtime);
}

createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(readFileSync(join(HERE, 'screen.html'))); }
    if (url.pathname === '/api/runs') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ runs: runs(), spent: existsSync(join(OUT, 'index.json')) ? JSON.parse(readFileSync(join(OUT, 'index.json'), 'utf8')).spent : [] })); }
    if (url.pathname === '/api/harness') {
      const f = join(OUT, 'harness', 'latest.json');
      res.writeHead(200, { 'content-type': 'application/json' }); return res.end(existsSync(f) ? readFileSync(f) : 'null');
    }
    if (url.pathname === '/api/replays') {
      // Real replays (replay/<tag>) and the harness paid replay (harness/stages/replay/<tag>); the per-turn failure list is trimmed.
      const list = [...listReplays(join(OUT, 'replay')), ...listReplays(join(OUT, 'harness', 'stages', 'replay'))];
      res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(list));
    }
    if (url.pathname === '/api/run') {
      const file = url.searchParams.get('file') || '';
      if (!/^[\w.-]+\/[\w.-]+\.json$/.test(file)) throw new Error('bad file');
      res.writeHead(200, { 'content-type': 'application/json' }); return res.end(readFileSync(join(OUT, file)));
    }
    res.writeHead(404); res.end('not found');
  } catch (e) { res.writeHead(500); res.end(String(e.message || e)); }
}).listen(PORT, '127.0.0.1', () => console.log(`AI lab screen on http://127.0.0.1:${PORT}`));
