// Build a production-only HQ artifact with explicit public client binding and source provenance.
import{execFileSync}from'node:child_process';import{mkdirSync,readFileSync,writeFileSync}from'node:fs';import{resolve}from'node:path';
const ref=process.env.FLEET_CONTROL_REF;const binding=JSON.parse(readFileSync(new URL('./review-binding.json',import.meta.url)));if(!ref||ref!==binding.ref)throw Error('Explicit control binding required');
const sha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();if(execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim())throw Error('Commit all source before producing the release artifact');
const keys=JSON.parse(execFileSync('supabase',['projects','api-keys','--remote='+ref,'--output','json'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));const anon=keys.find(k=>k.name==='anon')?.api_key;if(!anon)throw Error('Public control key unavailable');
const dir=resolve('control/app/dist');
execFileSync(process.execPath,['node_modules/vite/bin/vite.js','build','--config','control/app/vite.config.ts','--outDir',dir],{stdio:'inherit',env:{...process.env,VITE_CONTROL_FAKE:'0',VITE_CONTROL_SUPABASE_URL:`https://${ref}.supabase.co`,VITE_CONTROL_SUPABASE_ANON_KEY:anon}});
writeFileSync(dir+'/version.json',JSON.stringify({commit:sha,application:'wassel-hq',controlProjectRef:ref})+'\n');
writeFileSync(dir+'/vercel.json',JSON.stringify({version:2,headers:[{source:'/(.*)',headers:[{key:'X-Frame-Options',value:'DENY'},{key:'X-Content-Type-Options',value:'nosniff'},{key:'Referrer-Policy',value:'no-referrer'},{key:'X-Robots-Tag',value:'noindex, nofollow'}]},{source:'/version.json',headers:[{key:'Cache-Control',value:'no-store'}]}]},null,2)+'\n');
const html=readFileSync(dir+'/index.html','utf8').replace('</head>',`<meta name="source-commit" content="${sha}" /></head>`);writeFileSync(dir+'/index.html',html);
console.log(JSON.stringify({artifact:dir,source:sha,controlRef:ref}));
