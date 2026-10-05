import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const ignored = new Set(['node_modules','.git','dist']);
const files=[];
function walk(dir) {
  for (const item of readdirSync(dir,{withFileTypes:true})) {
    if (ignored.has(item.name)) continue;
    const file=join(dir,item.name);
    if (item.isDirectory()) walk(file); else files.push(file);
  }
}
walk('.');
const forbiddenPatterns = [new RegExp('zhqqsx'+'wealdwqzrbpwyv'), new RegExp('app\\.'+'wassel\\.re'), new RegExp('wassel-'+'deck-worker|wassel-'+'claude-runner|wassel-'+'wa-agent')];
for (const file of files) {
  if (/\.(png|jpg|jpeg|otf|ttf|woff2?|tsbuildinfo)$/.test(file)) continue;
  if (forbiddenPatterns.some(pattern=>pattern.test(readFileSync(file,'utf8')))) throw new Error(`Source connection found: ${file}`);
  if (/(^|[\\/])(?:secrets|\.vercel|\.env)([\\/]|$)/.test(file)) throw new Error(`Disallowed source artifact: ${file}`);
}
const inventory=JSON.parse(readFileSync('config/api-isolation-inventory.json','utf8')).wrappedEntryPoints;
const actual=files.filter(file=>file.replaceAll('\\','/').startsWith('api/')&&!file.replaceAll('\\','/').includes('/_lib/')&&file.endsWith('.ts'));
for (const file of actual) {
  const source=readFileSync(file,'utf8');
  if (/^export default /m.test(source)&&!source.includes('export default isolatedHandler(')) throw new Error(`Unguarded API: ${file}`);
}
if (inventory.length !== actual.length) throw new Error('API isolation inventory is stale');
for (const name of ['invite-user', 'delete-user', 'inbox', 'project-details-ai-v2']) {
  const source = readFileSync(`supabase/functions/${name}/index.ts`, 'utf8');
  if (!source.includes('Deno.serve(setupOnlyHandler(')) throw new Error(`Unguarded Edge Function: ${name}`);
}
if (JSON.parse(readFileSync('vercel.json','utf8')).crons.length) throw new Error('Crons must be empty during setup');
console.log(`Source isolation audit passed: ${files.length} files, ${actual.length} guarded API entries, no scheduled jobs.`);
