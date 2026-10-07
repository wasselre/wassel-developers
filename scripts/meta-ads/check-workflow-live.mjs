// Independent-account QA fixture only. Never activates an object or a worker.
// A private durable journal is written BEFORE each create; reruns reconcile it.
import assert from 'node:assert/strict';
import {createServer,loadEnv} from 'vite';
import {readFileSync,writeFileSync,existsSync,mkdirSync,renameSync,rmdirSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {deflateSync} from 'node:zlib';
import {createHash} from 'node:crypto';
const root=process.cwd(),env=loadEnv('development',root,'');
for(const [k,v] of Object.entries(env))if(process.env[k]===undefined)process.env[k]=v;
const create=process.argv.includes('--create-paused-fixture');
const format=process.argv.find(x=>x.startsWith('--format='))?.slice(9)??'image';assert.ok(['image','video','carousel'].includes(format));
if(create)process.env.ALKHOYOOL_META_WORKFLOW_ENABLED='true';
const file=`C:/Users/rayan/.codex/private/alkhoyool-meta-workflow-qa${format==='image'?'':'-'+format}.json`,lock=file+'.lock';
mkdirSync(dirname(file),{recursive:true});
if(create)mkdirSync(lock);
const server=await createServer({configFile:false,resolve:{alias:{'@':resolve('src')}},optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true,hmr:false,watch:null},appType:'custom'});
function png(width,height,seed=0) {
 const signature=Buffer.from([137,80,78,71,13,10,26,10]);
 const crc=b=>{let c=0xffffffff;for(const x of b){c^=x;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;};
 const chunk=(type,data)=>{const t=Buffer.from(type),size=Buffer.alloc(4),sum=Buffer.alloc(4);size.writeUInt32BE(data.length);sum.writeUInt32BE(crc(Buffer.concat([t,data])));return Buffer.concat([size,t,data,sum]);};
 const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;
 const pixels=Buffer.alloc(height*(width*3+1));
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){const i=y*(width*3+1)+1+x*3;pixels[i]=84+seed*20+Math.floor(35*y/height);pixels[i+1]=64+Math.floor(45*x/width);pixels[i+2]=125+Math.floor(45*y/height);}
 return Buffer.concat([signature,chunk('IHDR',header),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
}
let journal;
const save=()=>{writeFileSync(file+'.tmp',JSON.stringify(journal,null,2));renameSync(file+'.tmp',file);};
try {
 await server.ssrLoadModule('/api/_lib/networkIsolation.ts');
 const {MetaMarketingClient,loadMetaConfig}=await server.ssrLoadModule('/api/_lib/marketing/metaMarketingApi.ts');
 const client=new MetaMarketingClient(loadMetaConfig()),account=await client.getAdAccount();
 const {makeServiceClient}=await server.ssrLoadModule('/api/_lib/serviceClient.ts');const storage=makeServiceClient('script:alkhoyool-meta-synthetic-qa');
 if(process.argv.includes('--inspect-storage')){const b=await storage.storage.listBuckets();assert.ifError(b.error);console.log(JSON.stringify({buckets:b.data.map(x=>({id:x.id,public:x.public}))}));}
 assert.equal(account.currency,'SAR','This lane requires the bound SAR account.');
 const options=await client.workflowOptions();
 console.log(JSON.stringify({adAccountId:account.id,currency:account.currency,publishedLeadForms:options.forms.filter(x=>x.status==='ACTIVE').length,leadFormAccess:!options.formsError,formsError:options.formsError,advertisingEnabled:false}));
 if(process.argv.includes('--inspect')&&existsSync(file)){
  const saved=JSON.parse(readFileSync(file,'utf8'));
  for(const step of saved.steps.filter(x=>x.providerId)) console.log(JSON.stringify({key:step.key,state:step.state,remote:await client.workflowLookup(step.kind==='media'?(format==='video'?'advideos':'adimages'):step.kind==='adset'?'adsets':step.kind==='creative'?'adcreatives':'ads',step.name,step.providerId)},(k,v)=>['uri','image_url'].includes(k)?'[media URL redacted]':v));
 }
 if(!create){console.log('Read-only diagnostics completed; no objects created.');process.exitCode=0;}
 else {
  const {workflowSteps,adSetPayload}=await server.ssrLoadModule('/src/lib/metaConnection/workflow.ts');
  const {runWorkflowStep}=await server.ssrLoadModule('/api/_lib/meta/workflowRunner.ts');
  const {probeMedia,mediaPreflight}=await server.ssrLoadModule('/src/lib/metaConnection/media.ts');
  if(existsSync(file))journal=JSON.parse(readFileSync(file,'utf8'));
  else {
   const campaignId=crypto.randomUUID(),contentId=crypto.randomUUID(),files={};
   for(const variant of ['feed','vertical']){
    files[variant]=[];
    for(let i=0;i<(format==='carousel'?2:1);i++){
     const bytes=format==='video'?readFileSync(`C:/Users/rayan/.codex/private/alkhoyool-meta-qa-${variant}.mp4`):png(1080,variant==='feed'?1080:1920,i),probe=probeMedia(bytes);assert.deepEqual(mediaPreflight(probe,variant,format==='carousel').errors,[]);
     files[variant].push({fileId:crypto.randomUUID(),assetId:crypto.randomUUID(),bucket:'synthetic-qa',path:variant,...probe,sha256:createHash('sha256').update(bytes).digest('hex'),warnings:[]});
    }
   }
   journal={format,campaignState:'pending',campaignName:`Alkhoyool ${format} workflow QA PAUSED [AK-${campaignId}]`,plan:{campaignId,campaignName:'Full workflow QA',metaCampaignId:'',objective:'traffic',settings:{dailyBudget:100,country:'SA',destination:'website',url:'https://www.instagram.com/alkhoyool_ar/',policyReviewed:true},content:[{id:contentId,title:'Alkhoyool paused QA',revision:1,caption:'تجربة تقنية لحساب الخيول العربية — حملة متوقفة دون إنفاق.',approval:{round:1,synthetic_qa:true},media:files}]},steps:[]};save();
  }
  if(journal.campaignState==='pending'){
   journal.campaignState='attempted';save();
   const result=await client.createPausedCampaign({name:journal.campaignName,objective:'traffic'});journal.plan.metaCampaignId=result.id;save();
  }
  const parents=await client.findDraft(journal.campaignName);assert.equal(parents.length,1,'A prior campaign attempt must be reconciled; no duplicate will be created.');assert.equal(parents[0].status,'PAUSED');
  journal.plan.metaCampaignId=parents[0].id;journal.campaignState='created';
  if(!journal.steps.length)journal.steps=workflowSteps(journal.plan).map(s=>({...s,state:'pending'}));save();
  const store={read:async()=>({plan:journal.plan,steps:journal.steps,advertisingEnabled:false}),claim:async(key,retry)=>{
   const receipt=journal.steps.find(s=>s.key===key);const claimed=receipt.state==='pending'||receipt.state==='rejected'&&retry;
   if(claimed){receipt.state='attempted';receipt.token=crypto.randomUUID();save();}return {receipt:{...receipt},claimed};
  },finish:async(key,token,state,providerId,evidence,reason)=>{const receipt=journal.steps.find(s=>s.key===key);assert.equal(token,receipt.token);if(providerId&&receipt.providerId)assert.equal(providerId,receipt.providerId);
   Object.assign(receipt,{state,...(providerId?{providerId}:{}),...(evidence?{evidence}:{}),reason});save();}};
  const provider={workflowLookup:(edge,name,id)=>client.workflowLookup(edge,name,id),createReviewed:async(edge,payload)=>{
   try{return await client.createReviewed(edge,payload);}catch(e){journal.lastError={code:e.code??null,subcode:e.subcode??null,message:String(e.message).slice(0,500),userTitle:e.raw?.error?.error_user_title,userMessage:e.raw?.error?.error_user_msg};save();throw e;}}};
  for(const planned of journal.steps) {
   if(planned.state==='created')continue;
   if(planned.depends.some(key=>journal.steps.find(s=>s.key===key).state!=='created'))break;
   const result=await runWorkflowStep(store,provider,planned.key,process.argv.includes('--retry-rejected'),async(_plan,step)=>{
    const index=journal.plan.content[0].media[step.variant].findIndex(x=>x.fileId===step.fileId);
    const bytes=format==='video'?readFileSync(`C:/Users/rayan/.codex/private/alkhoyool-meta-qa-${step.variant}.mp4`):png(1080,step.variant==='feed'?1080:1920,index);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),journal.plan.content[0].media[step.variant][index].sha256);
    if(format!=='video')return {name:step.name,bytes:bytes.toString('base64')};
    assert.ok(storage,'Independent QA storage credentials missing.');
    const bucket='marketing-assets',path=`test-only/meta-workflow/${journal.plan.campaignId}/${step.variant}.mp4`;
    const upload=await storage.storage.from(bucket).upload(path,bytes,{contentType:'video/mp4',upsert:false});if(upload.error&&String(upload.error.statusCode)!=='409')throw upload.error;
    journal.storagePaths=[...new Set([...(journal.storagePaths??[]),path])];save();
    const signed=await storage.storage.from(bucket).createSignedUrl(path,3600);assert.ifError(signed.error);return {name:step.name,file_url:signed.data.signedUrl};});
   const row=result.steps.find(s=>s.key===planned.key);
   console.log(JSON.stringify({kind:row.kind,variant:row.variant,state:row.state,providerId:row.providerId,reason:row.reason}));
   if(row.state!=='created')break;
  }
  const verified=journal.steps.every(s=>s.state==='created');
  console.log(JSON.stringify({fullWorkflowVerified:verified,metaCampaignId:journal.plan.metaCampaignId,verifiedSteps:journal.steps.filter(s=>s.state==='created').length,totalSteps:journal.steps.length,
   advertisingEnabled:false,...(!verified?{lastError:journal.lastError}:{} )}));
  if(!verified)process.exitCode=1;
  if(verified&&journal.storagePaths?.length&&!journal.storageCleaned){assert.ok(journal.storagePaths.every(x=>x.startsWith(`test-only/meta-workflow/${journal.plan.campaignId}/`)));const removed=await storage.storage.from('marketing-assets').remove(journal.storagePaths);assert.ifError(removed.error);journal.storageCleaned=true;save();}
 }
}catch(e){let message=String(e.message);for(const value of [env.META_APP_SECRET,env.META_SYSTEM_USER_TOKEN].filter(Boolean))message=message.split(value).join('[redacted]');console.error(JSON.stringify({message,code:e.code??null,subcode:e.subcode??null,retryAfterSeconds:e.retryAfterSeconds}));process.exitCode=1;}
finally{await server.close();if(create)rmdirSync(lock);}
