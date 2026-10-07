// Native ESM smoke test catches import/runtime failures hidden by Vite bundling.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
const root = process.cwd(), parent = resolve(root, 'node_modules');
const temporary = mkdtempSync(join(parent, '.meta-native-')), visited = new Set();
function emit(path) {
  if (visited.has(path)) return; visited.add(path);
  const local = relative(root, path); assert.ok(local !== '..' && !local.startsWith('..' + sep));
  const output = join(temporary, local.replace(/\.ts$/, '.js'));
  mkdirSync(dirname(output), { recursive: true });
  const source = readFileSync(path, 'utf8');
  for (const statement of ts.createSourceFile(path, source, ts.ScriptTarget.ESNext, true).statements) {
    if (!ts.isImportDeclaration(statement) || statement.importClause?.isTypeOnly || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const name = statement.moduleSpecifier.text; if (!name.startsWith('.')) continue;
    const target = resolve(dirname(path), name);
    const dependency = [target.replace(/\.js$/, '.ts'), target, target + '.ts'].find(existsSync);
    assert.ok(dependency, `Cannot resolve ${name}`); emit(dependency);
  }
  writeFileSync(output, ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText);
}
try {
  writeFileSync(join(temporary, 'package.json'), '{"type":"module"}');
  emit(resolve(root, 'api/meta.ts')); emit(resolve(root, 'middleware.ts'));
  const runner = join(temporary, 'check.mjs');
  writeFileSync(runner, `
    import assert from 'node:assert/strict';
    globalThis.fetch=()=>{throw Error('Unexpected external request')};
    const api=(await import('./api/meta.js')).default;
    const middleware=(await import('./middleware.js')).default;
    assert.equal(middleware(new Request('https://alkhoyool.invalid/api/meta')).headers.get('x-middleware-next'),'1');
    assert.equal(middleware(new Request('https://alkhoyool.invalid/api/marketing-os')).status,503);
    async function request(method) {
      let response; const res={statusCode:0,setHeader(){},end(body){response={status:this.statusCode,body:JSON.parse(body)}}};
      await api({url:'/api/meta',method,headers:{},body:'{}'},res);return response;
    }
    assert.equal((await request('GET')).status,401);
    assert.equal((await request('POST')).status,401);
    assert.equal((await request('DELETE')).status,405);
    console.log('PASS native Meta API/middleware: sign-in required, writes blocked, legacy execution disabled.');
  `);
  console.log(execFileSync(process.execPath, [runner], { encoding: 'utf8', timeout: 15000 }).trim());
} finally {
  assert.equal(dirname(resolve(temporary)), parent);
  assert.ok(resolve(temporary).startsWith(join(parent, '.meta-native-')));
  rmSync(temporary, { recursive: true, force: true });
}
