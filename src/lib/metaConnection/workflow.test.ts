import {afterEach,describe,it,expect,vi} from 'vitest';
import {adSetPayload,creativePayload,adPayload,validateSettings,workflowSteps,publicWorkflowView,type WorkflowPlan,type WorkflowReceipt,type MediaEvidence} from './workflow';
import {mediaPreflight,probeMedia} from './media';
import {validWorkflowPayload} from './workflowPolicy';
import {guardMetaMutations} from '../../../api/_lib/meta/transport';
import {metaAds} from '../isolation/deployment';
import {runWorkflowStep,type WorkflowStore,verifyWorkflowObject} from '../../../api/_lib/meta/workflowRunner';
import {metaHttp} from '../../../api/_lib/meta/http';
import {AuthError} from '../../../api/_lib/auth';
export const syntheticPlan=():WorkflowPlan=>{
  const file=(id:string,width:number,height:number):MediaEvidence=>({fileId:id,assetId:id,bucket:'test',path:id,mime:'image/png',bytes:100,width,height,sha256:'synthetic',kind:'image',warnings:[]});
  return {campaignId:'00000000-0000-0000-0000-000000000001',campaignName:'Synthetic',metaCampaignId:'123',objective:'traffic',settings:{lifetimeBudget:100,endsAt:'2099-01-01T00:00:00Z',country:'SA',destination:'website',url:'https://example.com',policyReviewed:true},
    content:[{id:'00000000-0000-0000-0000-000000000002',title:'Synthetic approved',revision:1,caption:'Approved caption',approval:{round:1},media:{feed:[file('feed',1080,1080)],vertical:[file('vertical',1080,1920)]}}]};
};
afterEach(()=>vi.unstubAllEnvs());
describe('complete paused Instagram workflow',()=>{
  it('builds separate Instagram-only placements, splits rather than increases budget, and always pauses',()=>{
    const p=syntheticPlan(),steps=workflowSteps(p),sets=steps.filter(x=>x.kind==='adset').map(x=>adSetPayload(p,x));
    expect(steps).toHaveLength(8);expect(sets.reduce((n,s)=>n+Number(s.lifetime_budget),0)).toBe(10000);
    expect(sets.every(s=>s.status==='PAUSED'&&validWorkflowPayload('adsets',s))).toBe(true);
    expect(sets[0]!.targeting).toEqual({geo_locations:{countries:['SA']},publisher_platforms:['instagram'],instagram_positions:['stream'],device_platforms:['mobile']});
    expect(sets[1]!.targeting).toMatchObject({instagram_positions:['story','reels']});
    p.settings.lifetimeBudget=99.99;expect(steps.filter(x=>x.kind==='adset').reduce((n,s)=>n+Number(adSetPayload(p,s).lifetime_budget),0)).toBe(9999);
  });
  it.each(['gender','age_min','age_max','facebook_positions','custom_audiences'])('rejects unreviewed housing targeting field %s',key=>{
    const p=syntheticPlan(),s=adSetPayload(p,workflowSteps(p)[0]!);(s.targeting as Record<string,unknown>)[key]='unsafe';expect(validWorkflowPayload('adsets',s)).toBe(false);
  });
  it('requires explicit content review, valid objective/destination, HTTPS and sufficient planned budget',()=>{
    const p=syntheticPlan();for(const settings of [{...p.settings,policyReviewed:false},{...p.settings,lifetimeBudget:10},{...p.settings,url:'http://example.com'},{...p.settings,url:'https://user:secret@example.com'}])expect(()=>validateSettings(settings,p.objective)).toThrow();
    expect(()=>validateSettings(p.settings,'leads')).toThrow();expect(()=>validateSettings({...p.settings,destination:'instant_form',leadFormId:'12'},'leads')).not.toThrow();
  });
  it.each(['instant_form','whatsapp'] as const)('builds the %s destination with bound promoted Page and matching CTA',destination=>{
    const p=syntheticPlan();p.objective='leads';p.settings={...p.settings,destination,leadFormId:'1234',url:destination==='whatsapp'?'https://wa.me/966500000000':'https://example.com/privacy'};
    const steps=workflowSteps(p),adset=adSetPayload(p,steps[0]!);expect(validWorkflowPayload('adsets',adset)).toBe(true);expect(adset.promoted_object).toEqual({page_id:metaAds.pageId});
    const c=creativePayload(p,steps[2]!,[{...steps[1]!,state:'created',providerId:'imagehash123'}]);expect(validWorkflowPayload('adcreatives',c)).toBe(true);
    expect((c.object_story_spec as {link_data:{call_to_action:{type:string}}}).link_data.call_to_action.type).toBe(destination==='whatsapp'?'WHATSAPP_MESSAGE':'SIGN_UP');
  });
  it('does not expose private attempt leases in browser responses',()=>{const p=syntheticPlan();expect(JSON.stringify(publicWorkflowView({plan:p,steps:[{...workflowSteps(p)[0]!,state:'attempted',token:'private-lease'}],advertisingEnabled:false}))).not.toContain('private-lease');});
  it('accepts Meta-generated video thumbnails without confusing them with a selected image',()=>{
    const p=syntheticPlan();Object.assign(p.content[0]!.media.feed[0]!,{kind:'video',mime:'video/mp4',duration:2,codec:'avc1'});
    const steps=workflowSteps(p),media={...steps[1]!,state:'created' as const,providerId:'1234',evidence:{thumbnail:'https://example.com/thumb.jpg'}},step={...steps[2]!,state:'attempted' as const};
    const payload=creativePayload(p,step,[media]),story=payload.object_story_spec as {video_data:Record<string,unknown>};story.video_data.image_hash='metaGeneratedThumbnail';
    expect(verifyWorkflowObject(p,step,[media],{...payload,id:'12345',account_id:metaAds.adAccountId})).not.toBeNull();
  });
  it('keeps approved copy and bound identities, without creative auto-enhancement',()=>{
    const p=syntheticPlan(),step=workflowSteps(p).find(x=>x.kind==='creative')!;
    const payload=creativePayload(p,step,[{...workflowSteps(p)[1]!,state:'created',providerId:'imagehash123'}]);
    expect(payload.object_story_spec).toMatchObject({page_id:metaAds.pageId,instagram_user_id:metaAds.instagramId,link_data:{message:'Approved caption',image_hash:'imagehash123'}});
    expect(validWorkflowPayload('adcreatives',payload)).toBe(true);
    (payload.object_story_spec as Record<string,unknown>).page_id='foreign';expect(validWorkflowPayload('adcreatives',payload)).toBe(false);
  });
  it('creates compatible image carousel cards without substituting unapproved designs',()=>{
    const p=syntheticPlan();p.content[0]!.media.feed.push({...p.content[0]!.media.feed[0]!,fileId:'second'});
    const step=workflowSteps(p).find(x=>x.kind==='creative')!,media=workflowSteps(p).filter(x=>x.kind==='media'&&x.variant==='feed').map((x,i)=>({...x,state:'created' as const,providerId:`imagehash${i}`}));
    expect(validWorkflowPayload('adcreatives',creativePayload(p,step,media))).toBe(true);
  });
  it.each(['ACTIVE','ARCHIVED','DELETED'])('transport rejects %s and arbitrary node updates',async status=>{
    vi.stubEnv('APP_META_WORKFLOW_ENABLED','true');const fetcher=vi.fn(),guard=guardMetaMutations(fetcher);
    const payload=new URLSearchParams(Object.entries({...adPayload({key:'a',kind:'ad',variant:'feed',depends:[],name:'AKW-test'},'1','2'),status}).map(([k,v])=>[k,typeof v==='string'?v:JSON.stringify(v)]));
    await expect(guard(`https://graph.facebook.com/${metaAds.graphVersion}/act_${metaAds.adAccountId}/ads`,{method:'POST',body:payload})).rejects.toThrow();
    await expect(guard(`https://graph.facebook.com/${metaAds.graphVersion}/123`,{method:'POST',body:new URLSearchParams({status:'ACTIVE'})})).rejects.toThrow();expect(fetcher).not.toHaveBeenCalled();
  });
  it('permits only the bound-account reviewed workflow and requires its own runtime flag',async()=>{
    const p=syntheticPlan(),payload=adSetPayload(p,workflowSteps(p)[0]!),body=new URLSearchParams(Object.entries(payload).map(([k,v])=>[k,typeof v==='string'?v:JSON.stringify(v)])),url=`https://graph.facebook.com/${metaAds.graphVersion}/act_${metaAds.adAccountId}/adsets`;
    const fetcher=vi.fn(async()=>Response.json({id:'1'}));vi.stubEnv('APP_META_WORKFLOW_ENABLED','false');await expect(guardMetaMutations(fetcher)(url,{method:'POST',body})).rejects.toThrow();
    vi.stubEnv('APP_META_WORKFLOW_ENABLED','true');await guardMetaMutations(fetcher)(url,{method:'POST',body});await expect(guardMetaMutations(fetcher)(url.replace(metaAds.adAccountId,'999'),{method:'POST',body})).rejects.toThrow();expect(fetcher).toHaveBeenCalledOnce();
  });
  it('measures PNG bytes and blocks incompatible slots, low resolution and oversized exports',()=>{
    const b=new Uint8Array(33),v=new DataView(b.buffer);b.set([137,80,78,71,13,10,26,10],0);v.setUint32(8,13);b.set([73,72,68,82],12);v.setUint32(16,1080);v.setUint32(20,1920);
    const m=probeMedia(b);expect(m.width).toBe(1080);expect(mediaPreflight(m,'vertical').errors).toEqual([]);expect(mediaPreflight(m,'feed').errors).not.toEqual([]);
    expect(mediaPreflight({...m,width:600},'vertical').errors.join(' ')).toContain('1080');expect(mediaPreflight({...m,bytes:31*1048576},'vertical').errors.join(' ')).toContain('30 MB');
    expect(()=>probeMedia(new Uint8Array([1,2,3]))).toThrow();
  });
  it('rejects unsupported codec, duration, video carousel and mismatched aspect ratio',()=>{
    const v={kind:'video' as const,mime:'video/mp4',bytes:1000,width:1080,height:1920,duration:30,codec:'avc1'};
    expect(mediaPreflight(v,'vertical').errors).toEqual([]);expect(mediaPreflight({...v,codec:'hvc1'},'vertical').errors).not.toEqual([]);expect(mediaPreflight({...v,duration:120},'vertical').errors).not.toEqual([]);expect(mediaPreflight(v,'vertical',true).errors).not.toEqual([]);
  });
  it('requires PAUSED provider evidence, correct parent, correct budget and owned account',()=>{
    const p=syntheticPlan(),s={...workflowSteps(p)[0]!,state:'attempted' as const},payload=adSetPayload(p,s),remote={...payload,id:'12',account_id:metaAds.adAccountId};
    expect(verifyWorkflowObject(p,s,[],remote)?.status).toBe('PAUSED');for(const patch of [{status:'ACTIVE'},{campaign_id:'999'},{lifetime_budget:999},{account_id:'foreign'}])expect(verifyWorkflowObject(p,s,[],{...remote,...patch})).toBeNull();
  });
  it('checks geography and mobile-only placement while accepting Meta ordering/defaults',()=>{
    const p=syntheticPlan(),s={...workflowSteps(p)[0]!,state:'attempted' as const},payload=adSetPayload(p,s),targeting=payload.targeting as Record<string,unknown>;
    const remote={...payload,id:'12',account_id:metaAds.adAccountId,targeting:{...targeting,age_min:18,age_max:65,geo_locations:{countries:['SA'],location_types:['home','recent']}}};
    expect(verifyWorkflowObject(p,s,[],remote)).not.toBeNull();
    for(const patch of [{geo_locations:{countries:['US']}},{device_platforms:['desktop']},{publisher_platforms:['facebook']},{geo_locations:{countries:['SA'],excluded_countries:['SA']}}])expect(verifyWorkflowObject(p,s,[],{...remote,targeting:{...remote.targeting,...patch}})).toBeNull();
  });
  it('verifies an image by its hash, rather than Meta account-qualified image id',()=>{
    const p=syntheticPlan(),s={...workflowSteps(p)[1]!,state:'attempted' as const,providerId:'imagehash123'};
    expect(verifyWorkflowObject(p,s,[],{id:`${metaAds.adAccountId}:imagehash123`,hash:'imagehash123',width:1080,height:1080})).not.toBeNull();
  });
  it('HTTP authorizes every workflow operation and rejects caller overrides/activation',async()=>{
    const p=syntheticPlan(),workflow=vi.fn(async()=>({advertisingEnabled:false})),authorize=vi.fn(async()=>{});
    const request=(body:unknown)=>new Request('https://app.invalid/api/meta',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const base={action:'workflow_prepare',campaign_id:p.campaignId,settings:p.settings,content_ids:[p.content[0]!.id]};
    expect((await metaHttp(request(base),{authorize,workflow})).status).toBe(200);
    expect((await metaHttp(request({...base,status:'ACTIVE'}),{authorize,workflow})).status).toBe(400);
    expect((await metaHttp(request({...base,token:'caller-token'}),{authorize,workflow})).status).toBe(400);
    expect((await metaHttp(request({...base,campaign_id:'foreign'}),{authorize,workflow})).status).toBe(400);
    expect((await metaHttp(request(base),{authorize:async()=>{throw new AuthError(403,'Forbidden');},workflow})).status).toBe(403);
    expect((await metaHttp(new Request(`https://app.invalid/api/meta?campaign_id=${p.campaignId}&view=workflow&view=options`),{authorize,workflow})).status).toBe(400);
    expect(workflow).toHaveBeenCalledOnce();
  });
  it('reconciles a timed-out create and does not create a duplicate',async()=>{
    const p=syntheticPlan();let step:WorkflowReceipt={...workflowSteps(p)[0]!,state:'pending'};let created=false;
    const store:WorkflowStore={read:async()=>({plan:p,steps:[step],advertisingEnabled:false}),claim:async()=>{const claimed=step.state==='pending';if(claimed)step={...step,state:'attempted',token:'lease'};return {receipt:step,claimed};},finish:async(_key,_token,state,providerId,evidence)=>{step={...step,state:state as WorkflowReceipt['state'],providerId:providerId??step.providerId,evidence};}};
    const provider={createReviewed:vi.fn(async()=>{created=true;throw Error('Lost HTTP response');}),workflowLookup:vi.fn(async()=>created?[{...adSetPayload(p,step),id:'12',account_id:metaAds.adAccountId}]:[])};
    await runWorkflowStep(store,provider,step.key,false,async()=>({}));expect(step.state).toBe('uncertain');await runWorkflowStep(store,provider,step.key,false,async()=>({}));expect(step.state).toBe('created');expect(provider.createReviewed).toHaveBeenCalledOnce();
  });
  it('blocks missing dependencies and never marks a processing video ready',async()=>{
    const p=syntheticPlan(),m=p.content[0]!.media.feed[0]!;m.kind='video';m.mime='video/mp4';m.duration=30;
    const s={...workflowSteps(p)[1]!,state:'attempted' as const};expect(verifyWorkflowObject(p,s,[],{id:'1',status:{video_status:'processing'}})).toBeNull();
    const store={read:async()=>({plan:p,steps:[s],advertisingEnabled:false as const}),claim:vi.fn(),finish:vi.fn()};
    await expect(runWorkflowStep(store,{createReviewed:vi.fn(),workflowLookup:vi.fn()},s.key,false,async()=>({}))).rejects.toThrow('preceding');expect(store.claim).not.toHaveBeenCalled();
  });
});
