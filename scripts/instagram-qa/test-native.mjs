// Execute the unbundled Node API graph; bundler-only tests hide ESM import failures.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
const root=process.cwd(),parent=resolve(root,'node_modules');
const temporary=mkdtempSync(join(parent,'.instagram-native-')),visited=new Set();
function emit(path) {
  if(visited.has(path)) return;visited.add(path);
  const local=relative(root,path);assert.ok(local!=='..'&&!local.startsWith('..'+sep));
  const output=join(temporary,local.replace(/\.ts$/,'.js'));
  mkdirSync(dirname(output),{recursive:true});
  const source=readFileSync(path,'utf8');
  if(path.endsWith('.json')) {writeFileSync(output,source);return;}
  for(const statement of ts.createSourceFile(path,source,ts.ScriptTarget.ESNext,true).statements) {
    if(!ts.isImportDeclaration(statement)||statement.importClause?.isTypeOnly||!ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const name=statement.moduleSpecifier.text;if(!name.startsWith('.')) continue;
    const target=resolve(dirname(path),name);
    const dependency=[target.replace(/\.js$/,'.ts'),target,target+'.ts',join(target,'index.ts')].find(existsSync);
    assert.ok(dependency,`Cannot resolve ${name}`);emit(dependency);
  }
  writeFileSync(output,ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText);
}
try {
  writeFileSync(join(temporary,'package.json'),'{"type":"module"}');
  emit(resolve(root,'api/instagram.ts'));emit(resolve(root,'api/cron/instagram.ts'));emit(resolve(root,'middleware.ts'));
  const runner=join(temporary,'check.mjs');
  writeFileSync(runner,`
    import assert from 'node:assert/strict';
    globalThis.fetch=()=>{throw Error('Unexpected external request')};
    const api=(await import('./api/instagram.js')).default;
    const cron=(await import('./api/cron/instagram.js')).default;
    const middleware=(await import('./middleware.js')).default;
    for(const path of ['/api/instagram','/api/cron/instagram']) {
      assert.equal(middleware(new Request('https://app.invalid'+path)).headers.get('x-middleware-next'),'1');
    }
    async function request(handler,url,headers={}) {
      let response;
      const res={statusCode:0,setHeader(){},end(body){response={status:this.statusCode,body:JSON.parse(body)}}};
      await handler({url,method:'GET',headers},res);return response;
    }
    assert.equal((await request(api,'/api/instagram')).status,401);
    assert.equal((await request(cron,'/api/cron/instagram')).status,401);
    const disabled=await request(cron,'/api/cron/instagram',{authorization:'Bearer '+'x'.repeat(32)});
    assert.equal(disabled.status,503);assert.equal(disabled.body.ready,false);
    console.log('PASS native Node ESM API and middleware graphs; reviewed routes forward, auth boundaries hold, inactive cron makes no external request.');
  `);
  console.log(execFileSync(process.execPath,[runner],{encoding:'utf8',timeout:15000,env:{...process.env,
    APP_PROJECT_REF:'faketestproject00000',SUPABASE_URL:'https://faketestproject00000.supabase.co',
    // The binding is on since 28 Nov (TEST recordings): a deployment without its own flag must stay inactive.
    APP_INSTAGRAM_ENABLED:'',BUNDLE_SOCIAL_API_KEY:'synthetic',BUNDLE_SOCIAL_TEAM_ID:'00000000-0000-4000-8000-000000000002',BUNDLE_SOCIAL_ORGANIZATION_ID:'00000000-0000-4000-8000-000000000001',
    SUPABASE_SERVICE_ROLE_KEY:'synthetic',CRON_SECRET:'x'.repeat(32)}}).trim());
} finally {
  assert.equal(dirname(resolve(temporary)),parent);
  assert.ok(resolve(temporary).startsWith(join(parent,'.instagram-native-')));
  rmSync(temporary,{recursive:true,force:true});
}
