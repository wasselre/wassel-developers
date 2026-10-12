import { getIndependentServiceClient } from '../_lib/serviceClient.mjs';
export class ReplyStore {
  constructor(env) {
    if(env.SUPABASE_URL!=='https://bcarvwvdwybriatohjoz.supabase.co')throw new Error('target_mismatch');
    this.client=getIndependentServiceClient(env.SUPABASE_URL,env.SUPABASE_SERVICE_ROLE_KEY,'scripts:manychat-replies');
  }
  async rpc(name, params) {
    const {data,error}=await this.client.rpc('alkhoyool_manychat_'+name,params);
    if(error)throw new Error('queue_unavailable'); return data;
  }
  lease(token,action){return this.rpc('browser_lease',{p_token:token,p_action:action});}
  claim(token){return this.rpc('reply_claim',{p_token:token});}
  begin(token,requestId,window,baseline){return this.rpc('reply_begin',{p_token:token,p_request:requestId,p_window:window,p_baseline:baseline});}
  finish(token,requestId,result){return this.rpc('reply_finish',{p_token:token,p_request:requestId,p_state:result.state,p_code:result.state==='uncertain'?'acknowledgement_unknown':null,p_event:result.eventId||null,p_message:result.messageId||null});}
  async heartbeat(){
    const {error,data}=await this.client.from('alkhoyool_manychat_reply_settings').update({worker_heartbeat_at:new Date().toISOString()}).eq('account_id','1569714').eq('worker_enabled',true).select('account_id');
    if(error)throw new Error('queue_unavailable');
    if(data?.length!==1)throw new Error('worker_disabled');
  }
  /** Both database gates, read without announcing readiness. */
  async enabled(){
    const {data,error}=await this.client.from('alkhoyool_manychat_reply_settings').select('requests_enabled,worker_enabled').eq('account_id','1569714').single();
    if(error)throw new Error('queue_unavailable');return data.requests_enabled===true&&data.worker_enabled===true;
  }
  async offline(){
    const {error}=await this.client.from('alkhoyool_manychat_reply_settings').update({worker_heartbeat_at:null}).eq('account_id','1569714');
    if(error)throw new Error('queue_unavailable');
  }
  async probeContact(){
    const {data,error}=await this.client.from('alkhoyool_manychat_contacts').select('contact_id,whatsapp_id').eq('account_id','1569714').not('whatsapp_id','is',null).limit(1).single();
    if(error||!/^\d+$/.test(data?.whatsapp_id||''))throw new Error('source_unavailable');return data;
  }
  /** Replies this lease token claimed and never finished (preparing or attempting). */
  async claimedBy(token){
    const {data,error}=await this.client.from('alkhoyool_manychat_reply_outbox').select('request_id,state').eq('account_id','1569714').eq('worker_token',token).in('state',['preparing','attempting']);
    if(error)throw new Error('queue_unavailable');return data;
  }
  async read(requestId){
    const {data,error}=await this.client.from('alkhoyool_manychat_reply_outbox').select('*').eq('account_id','1569714').eq('request_id',requestId).single();
    if(error)throw new Error('queue_unavailable');return data;
  }
  async fail(token,requestId,reason){
    const job=await this.read(requestId);
    if(job.state==='attempting')return this.finish(token,requestId,{state:'uncertain'});
    if(job.state==='preparing')return this.rpc('reply_finish',{p_token:token,p_request:requestId,p_state:'blocked',p_code:['window_closed','recipient_changed','queue_expired','source_unavailable'].includes(reason)?reason:'preparation_failed',p_event:null,p_message:null});
    if(!['confirmed','blocked','uncertain'].includes(job.state))throw new Error('queue_unavailable');
  }
}
