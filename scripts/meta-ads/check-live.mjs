// Safe live smoke: validates a PAUSED payload without creating any Meta object.
import { createServer, loadEnv } from 'vite';
import { resolve } from 'node:path';
const env=loadEnv('development',process.cwd(),'');
for(const [key,value] of Object.entries(env)) if(process.env[key]===undefined) process.env[key]=value;
if(process.env.ALKHOYOOL_META_DRAFTS_ENABLED!=='true') throw Error('Explicit paused-draft runtime configuration required.');
const server=await createServer({configFile:false,resolve:{alias:{'@':resolve('src')}},optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true},appType:'custom'});
try {
  await server.ssrLoadModule('/api/_lib/networkIsolation.ts');
  const {checkMetaConnection}=await server.ssrLoadModule('/api/_lib/meta/connection.ts');
  const connection=await checkMetaConnection();
  if(!connection.connected) throw Error(`Connection unavailable: ${connection.reason}`);
  const {loadMetaConfig,MetaMarketingClient}=await server.ssrLoadModule('/api/_lib/marketing/metaMarketingApi.ts');
  const client=new MetaMarketingClient(loadMetaConfig());
  const name=`Alkhoyool validation-only ${crypto.randomUUID()}`;
  const result=await client.createPausedCampaign({name,objective:'leads'},true);
  if(result.id || result.success!==true) throw Error('Unexpected validation-only result.');
  if((await client.findDraft(name)).length) throw Error('Validation-only unexpectedly created a campaign.');
  console.log(JSON.stringify({connectionVerified:true,pausedCampaignValidation:true,campaignLookupVerified:true,createdObjects:0,advertisingEnabled:false}));
} catch(error) {
  let message=String(error.message);
  for(const value of [process.env.META_APP_SECRET,process.env.META_SYSTEM_USER_TOKEN].filter(Boolean)) message=message.split(value).join('[redacted]');
  console.error(JSON.stringify({code:error.code??null,subcode:error.subcode??null,message}));process.exitCode=1;
} finally {await server.close();}
