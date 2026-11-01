import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { ReplyStore } from './store.mjs';
import { runReplyOnce,reconcileReply } from './runner.mjs';
import { probeReplySource } from './preflight.mjs';
import { superviseReplies } from './supervisor.mjs';
const config=JSON.parse(readFileSync(new URL('../../config/manychat-replies.json',import.meta.url),'utf8'));
const [mode='once',file,requestId]=process.argv.slice(2);
// Server-only runtime file is optional in cloud; never read another app's env.
const env=file?parseEnv(readFileSync(file,'utf8')):process.env;
if(config.application!=='wassel-developers'||config.supabaseProjectRef!=='bcarvwvdwybriatohjoz'||config.accountId!=='1569714'
  ||config.senderEnabled!==true||env.MANYCHAT_REPLY_SENDER_ENABLED!=='true'||env.MANYCHAT_BROWSER_LEASE_PROTOCOL!=='postgres-v1')throw new Error('ManyChat reply worker is disabled pending the scoped capability release.');
if(!['once','watch','reconcile','probe'].includes(mode))throw new Error('Invalid reply worker mode.');
const store=new ReplyStore(env);let stopped=false,wake;
const stop=()=>{stopped=true;wake?.();};
process.on('SIGINT',stop);process.on('SIGTERM',stop);
const sleep=ms=>new Promise(resolve=>{if(stopped)return resolve();const timer=setTimeout(resolve,ms);wake=()=>{clearTimeout(timer);resolve();};});
try{
  if(mode==='probe')console.log(JSON.stringify(await probeReplySource(store,env)));
  else if(mode==='reconcile')console.log(JSON.stringify(await reconcileReply(store,env,requestId)));
  else {
    // Database blips are retried in-process; a claimed reply is never sent twice (supervisor.mjs).
    const result=await superviseReplies({mode,store,sleep,stopped:()=>stopped,
      probe:()=>probeReplySource(store,env),runOnce:()=>runReplyOnce(store,env,{ready:()=>store.heartbeat()}),
      log:entry=>(entry.status==='stopped'||entry.status==='retrying'?console.error:console.log)(JSON.stringify({application:'wassel-developers',accountId:'1569714',at:new Date().toISOString(),...entry}))});
    if(result.status==='stopped'){
      console.error('ManyChat reply worker stopped; inspect its queue and browser lease before restarting. No source send retry.');
      process.exitCode=1;
    }
  }
}catch{console.error('ManyChat reply worker stopped; inspect its queue and browser lease before restarting. No source send retry.');process.exitCode=1;}
finally{if(mode==='watch'||mode==='once')await store.offline().catch(()=>{});}
