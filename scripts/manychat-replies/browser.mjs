import { chromium } from 'playwright-core';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openSync, closeSync, writeFileSync, unlinkSync } from 'node:fs';
export class ReplyBrowser {
  constructor(env, request=fetch, connect=chromium.connectOverCDP.bind(chromium)) {
    this.apiKey=env.BROWSERBASE_API_KEY; this.project=env.BROWSERBASE_PROJECT_ID; this.context=env.MANYCHAT_BROWSERBASE_CONTEXT_ID;
    if (!this.apiKey || !this.project || !this.context) throw new Error('browser_configuration_missing');
    this.request=request; this.connectCDP=connect;
  }
  async api(path, method='GET', body) {
    let response;
    try { response=await this.request('https://api.browserbase.com/v1/'+path,{method,headers:{'X-BB-API-Key':this.apiKey,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(30000)}); }
    catch { throw new Error('browser_unavailable'); }
    if (!response.ok) throw new Error('browser_unavailable'); return response.json();
  }
  async open() {
    const context=await this.api('contexts/'+encodeURIComponent(this.context));
    if(context.projectId!==this.project)throw new Error('browser_project_mismatch');
    // Same machine-wide cookie Context exclusion as the history collector.
    this.lockPath=join(tmpdir(),'alkhoyool-manychat-context-'+createHash('sha256').update(this.project+':'+this.context).digest('hex')+'.lock');
    try { this.fd=openSync(this.lockPath,'wx',0o600); } catch { throw new Error('browser_context_busy'); }
    writeFileSync(this.fd,JSON.stringify({pid:process.pid,purpose:'normal-reply',startedAt:new Date().toISOString()}));
    this.creationAttempted=true;
    this.session=await this.api('sessions','POST',{projectId:this.project,timeout:600,keepAlive:false,browserSettings:{context:{id:this.context,persist:true},solveCaptchas:false,recordSession:false,logSession:false,viewport:{width:1440,height:1000}},userMetadata:{application:'alkhoyool-os',accountId:'1569714',purpose:'manychat-normal-reply'}});
    if(this.session.projectId!==this.project){this.session=undefined;throw new Error('browser_project_mismatch');}
    writeFileSync(this.lockPath,JSON.stringify({pid:process.pid,sessionId:this.session.id,purpose:'normal-reply'}));
    const connection=new URL(this.session.connectUrl);
    const expectedHost=this.session.region==='us-west-2'?'connect.usw2.browserbase.com':'connect.browserbase.com';
    if(connection.protocol!=='wss:' || !['connect.browserbase.com',expectedHost].includes(connection.hostname) || connection.port || connection.username || connection.password)throw new Error('browser_connection_mismatch');
    try { this.browser=await this.connectCDP(connection.href,{timeout:30000}); } catch { throw new Error('browser_unavailable'); }
    return this.browser.contexts()[0].newPage();
  }
  async close() {
    let confirmed=!this.creationAttempted;
    if(this.session?.id){
      try{await this.api('sessions/'+encodeURIComponent(this.session.id),'POST',{status:'REQUEST_RELEASE'});}catch{}
      try{await this.browser?.close();}catch{}
      for(let i=0;i<3;i++){
        try{const value=await this.api('sessions/'+encodeURIComponent(this.session.id));if(['COMPLETED','TIMED_OUT','ERROR'].includes(value.status)){confirmed=true;break;}}catch{}
        if(i<2)await new Promise(resolve=>setTimeout(resolve,1000));
      }
    }
    if(this.fd!==undefined){closeSync(this.fd);this.fd=undefined;if(confirmed)unlinkSync(this.lockPath);}
    if(!confirmed)throw new Error('browser_release_unconfirmed');
  }
}
