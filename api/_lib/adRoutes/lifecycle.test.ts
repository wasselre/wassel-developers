import { describe,expect,it,vi } from 'vitest';
import type { AdsAdapter } from '../ads/adapters/types.js';
import { fakeDb } from './fakes.js';
import { lifecycleCampaign,syncLifecycleCampaign,type LifecycleOptions } from './lifecycle.js';
const REF='00000000-0000-4000-8000-000000000123';
const NOW=Date.parse('2026-11-18T09:00:00Z');
function fixture(payer:'client'|'wassel'='client'){
  const f=fakeDb({
    mos_campaigns:[{id:REF,name:'Synthetic campaign',archived_at:null}],
    app_ad_platform_objects:[{id:'object-1',platform:'tiktok',kind:'campaign',external_id:'campaign-1',campaign_ref:REF,parent:'account-1',status:'DISABLE',ends_at:'2026-12-01T00:00:00Z',lifetime_budget:100,currency:'SAR'}],
    app_ad_platform_accounts:[{platform:'tiktok',external_id:'account-1',timezone:'Asia/Riyadh',currency:'SAR',test_account:false,connection_id:'connection-1'}],
    app_ads_billing_verifications:[{platform:'tiktok',account_id:'account-1',payer,stopped_at:null,removal_confirmed_at:null}],
    app_ad_holds:[],
  },{app_ads_operation_claim:()=>true,app_ads_operation_finish:()=>null,app_ad_hold_request_early_close:()=>({ok:true}),app_ad_hold_close:()=>({ok:false,reason:'early_close_not_due'})});
  const before=vi.fn(async()=>payer==='wassel'?{ok:true as const,holdId:'hold-1',amountHeld:100,required:true,mode:'wallet'}:null);
  const adapter={platform:'tiktok',readDelivery:vi.fn(async()=>({complete:true,status:'paused',components:[]})),protectAccount:vi.fn(async()=>undefined),activate:vi.fn(async()=>({state:'confirmed'})),pause:vi.fn(async()=>({state:'confirmed'})),readSpend:vi.fn(async()=>[])} as unknown as AdsAdapter;
  const options:LifecycleOptions={enabled:()=>true,activation:()=>true,adapter,before,protection:vi.fn(async()=>undefined),wasselAccess:vi.fn(async()=>undefined),feeEnabled:()=>true,fee:vi.fn(async()=>({accepted:true} as never)),settle:vi.fn(async()=>[]),now:()=>NOW};
  return {...f,adapter,before,options,run:(action:'activate'|'pause'|'end'|'recheck')=>lifecycleCampaign(f.db,f.db,'tiktok','campaign-1','actor',action,options)};
}
describe('campaign lifecycle',()=>{
  it('checks verified company-paid billing and a complete paused chain without a wallet hold',async()=>{
    const f=fixture();expect(await f.run('activate')).toMatchObject({state:'confirmed',hold_kept:false});
    expect(f.before).toHaveBeenCalledWith(f.db,expect.objectContaining({connectionMode:'client_owned',payer:undefined}));
    expect(f.options.protection).not.toHaveBeenCalled();expect(f.adapter.activate).toHaveBeenCalledTimes(1);
  });
  it('requires notice, fresh protection, outside-spend check and full hold before Wassel-paid activation',async()=>{
    const f=fixture('wassel');expect(await f.run('activate')).toMatchObject({state:'confirmed',hold_kept:true});
    expect(f.options.fee).toHaveBeenCalled();expect(f.options.protection).toHaveBeenCalledWith(f.db,'tiktok','account-1');
    expect(f.before).toHaveBeenCalledWith(f.db,expect.objectContaining({payer:'wassel',lifetimeBudgetSar:100}));
    expect(vi.mocked(f.adapter.protectAccount!).mock.invocationCallOrder[0]).toBeLessThan(f.before.mock.invocationCallOrder[0]!);
    expect(f.before.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(f.adapter.activate).mock.invocationCallOrder[0]!);
  });
  it('refuses missing billing, stopped billing and incomplete chains before holding money',async()=>{
    for(const mode of ['missing','stopped','mixed']){
      const f=fixture('wassel');if(mode==='missing')f.tables.app_ads_billing_verifications=[];
      if(mode==='stopped')f.tables.app_ads_billing_verifications![0]!.stopped_at='2026-11-18T00:00:00Z';
      if(mode==='mixed')vi.mocked(f.adapter.readDelivery!).mockResolvedValue({complete:true,status:'mixed',components:[]});
      await expect(f.run('activate')).rejects.toHaveProperty('status',409);expect(f.before).not.toHaveBeenCalled();expect(f.adapter.activate).not.toHaveBeenCalled();
    }
  });
  it('refuses stale protection before any hold or activation write',async()=>{
    const f=fixture('wassel');f.options.protection=async()=>{throw new Error('stale');};
    await expect(f.run('activate')).rejects.toThrow('stale');expect(f.before).not.toHaveBeenCalled();expect(f.adapter.activate).not.toHaveBeenCalled();
  });
  it('keeps financial responsibility and durable uncertainty after an ambiguous write',async()=>{
    const f=fixture('wassel');vi.mocked(f.adapter.activate).mockRejectedValue(new Error('lost response'));
    await expect(f.run('activate')).rejects.toMatchObject({code:'enable_unconfirmed',extra:{hold_kept:true}});
    expect(f.tables.app_ad_platform_objects![0]!.status).toBe('enable_unclear');
    expect(f.calls.some(call=>call.table==='rpc:app_ad_hold_cancel')).toBe(false);
  });
  it('cannot reopen an ended unheld campaign through pause',async()=>{
    const f=fixture();f.tables.app_ad_platform_objects![0]!.status='ENDED';
    await expect(f.run('pause')).rejects.toMatchObject({code:'campaign_ended'});expect(f.adapter.pause).not.toHaveBeenCalled();
    expect(await f.run('end')).toMatchObject({already_ended:true});
  });
  it.each(['ENDED','ending'])('rereads %s committed by another operator before claiming the activation lease',async terminal=>{
    const f=fixture();
    // PostgREST replies are detached snapshots, unlike shared in-memory fixture rows.
    const from=f.db.from.bind(f.db);
    f.db.from=((table:string)=>{const builder=from(table);if(table==='app_ad_platform_objects'){
      const single=builder.maybeSingle.bind(builder);builder.maybeSingle=async()=>structuredClone(await single());
    }return builder;}) as typeof f.db.from;
    const rpc=f.db.rpc.bind(f.db);
    f.db.rpc=((name:string,args:Record<string,unknown>)=>{
      if(name==='app_ads_operation_claim')f.tables.app_ad_platform_objects![0]!.status=terminal;
      return rpc(name,args);
    }) as typeof f.db.rpc;
    await expect(f.run('activate')).rejects.toMatchObject({code:'campaign_ended'});
    expect(f.tables.app_ad_platform_objects![0]!.status).toBe(terminal);
    expect(f.adapter.readDelivery).not.toHaveBeenCalled();expect(f.adapter.activate).not.toHaveBeenCalled();
    expect(f.before).not.toHaveBeenCalled();
    expect(f.calls.some(call=>call.table==='rpc:app_ads_operation_finish')).toBe(true);
  });
  it('rechecks caller access to the campaign reference read under the lease',async()=>{
    const f=fixture(),rpc=f.db.rpc.bind(f.db);
    f.db.rpc=((name:string,args:Record<string,unknown>)=>{
      if(name==='app_ads_operation_claim')f.tables.app_ad_platform_objects![0]!.campaign_ref='00000000-0000-4000-8000-000000000999';
      return rpc(name,args);
    }) as typeof f.db.rpc;
    await expect(f.run('activate')).rejects.toMatchObject({code:'campaign_not_readable'});
    expect(f.adapter.activate).not.toHaveBeenCalled();expect(f.before).not.toHaveBeenCalled();
    expect(f.calls.some(call=>call.table==='rpc:app_ads_operation_finish')).toBe(true);
  });
  it('requests early settlement and keeps an open hold after a confirmed end',async()=>{
    const f=fixture('wassel');f.tables.app_ad_holds=[{id:'hold-1',platform:'tiktok',campaign_ref:REF,external_campaign_id:'campaign-1',opened_at:'2026-11-17T09:00:00Z',status:'open'}];
    expect(await f.run('end')).toMatchObject({status:'ending',hold_kept:true});
    expect(f.tables.app_ad_platform_objects![0]!.status).toBe('ending');expect(f.options.settle).toHaveBeenCalled();
  });
  it('enforces caller row access before any lease or external request',async()=>{
    const f=fixture();const caller=fakeDb({mos_campaigns:[]}).db;
    await expect(lifecycleCampaign(f.db,caller,'tiktok','campaign-1','actor','activate',f.options)).rejects.toMatchObject({code:'campaign_not_readable'});
    expect(f.calls.some(call=>call.table.startsWith('rpc:'))).toBe(false);expect(f.adapter.activate).not.toHaveBeenCalled();
  });
  it('refuses real Wassel liability without independent provider access, even when switches and a proof row exist', async () => {
    const f=fixture('wassel');delete f.options.wasselAccess;
    await expect(f.run('activate')).rejects.toMatchObject({code:'provider_billing_pending'});
    expect(f.before).not.toHaveBeenCalled();expect(f.adapter.activate).not.toHaveBeenCalled();
  });

  it('enforces row scope for interactive spend refresh before provider reads or settlement', async () => {
    const f=fixture();const caller=fakeDb({mos_campaigns:[]}).db;
    await expect(syncLifecycleCampaign(f.db,'tiktok','campaign-1','actor',{...f.options,caller})).rejects.toMatchObject({code:'campaign_not_readable'});
    expect(f.adapter.readSpend).not.toHaveBeenCalled();expect(f.options.settle).not.toHaveBeenCalled();
  });

});
