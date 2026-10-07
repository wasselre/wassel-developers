import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { ReplyStore } from './store.mjs';
import { runReplyOnce,reconcileReply } from './runner.mjs';
const config=JSON.parse(readFileSync(new URL('../../config/manychat-replies.json',import.meta.url),'utf8'));
const [mode='once',file,requestId]=process.argv.slice(2);
// Server-only runtime file is optional in cloud; never read another app's env.
const env=file?parseEnv(readFileSync(file,'utf8')):process.env;
if(config.application!=='alkhoyool-os'||config.supabaseProjectRef!=='bcarvwvdwybriatohjoz'||config.accountId!=='1569714'
  ||config.senderEnabled!==true||env.MANYCHAT_REPLY_SENDER_ENABLED!=='true'||env.MANYCHAT_BROWSER_LEASE_PROTOCOL!=='postgres-v1')throw new Error('ManyChat reply worker is disabled pending the scoped capability release.');
if(!['once','watch','reconcile'].includes(mode))throw new Error('Invalid reply worker mode.');
const store=new ReplyStore(env);let stopped=false;
process.on('SIGINT',()=>{stopped=true;});process.on('SIGTERM',()=>{stopped=true;});
try{
  if(mode==='reconcile')console.log(JSON.stringify(await reconcileReply(store,env,requestId)));
  else do{
    await store.heartbeat();const result=await runReplyOnce(store,env);console.log(JSON.stringify(result));
    if(result.status==='stopped')break;
    if(mode==='watch'&&!stopped)await new Promise(resolve=>setTimeout(resolve,3000));
  }while(mode==='watch'&&!stopped);
}catch{console.error('ManyChat reply worker stopped; inspect its queue and browser lease before restarting. No source send retry.');process.exitCode=1;}
