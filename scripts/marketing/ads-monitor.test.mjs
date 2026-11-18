import { describe,expect,it,vi } from 'vitest';
import { parseMonitorArgs,runMonitorSetup } from './ads-monitor.mjs';
const company={slug:'synthetic',ref:'fakeproject0000',hosting:'wd-synthetic',origin:'https://synthetic.app.wassel.re'};
function fixture(){
  const sql=vi.fn(async(_ref,query)=>query.startsWith('SELECT')?[{name:'app_origin',value:company.origin},{name:'ads_monitor_secret',value:'synthetic-secret-never-print-1234567890'},{name:'ads_monitor_enabled',value:'false'}]:[]);
  const hosting=vi.fn(async path=>path.endsWith('/env')?{envs:[{key:'APP_PROJECT_REF',value:company.ref,target:['production']},{key:'APP_ORIGIN',value:company.origin,target:['production']}]}:{id:'project-synthetic',name:company.hosting});
  return{companies:[company],sql,hosting,fetcher:vi.fn(async()=>Response.json({checked:1,failed:0})),log:vi.fn(),random:()=> 'rotated-synthetic-secret-never-print-12345',manifest:{monitorEnabled:true}};
}
describe('per-company ad monitor setup',()=>{
  it('dry-runs without secrets, filesystem writes or external calls',async()=>{
    const f=fixture();expect(await runMonitorSetup(['configure','--slug','synthetic'],f)).toMatchObject({applied:false});
    expect(f.sql).not.toHaveBeenCalled();expect(f.hosting).not.toHaveBeenCalled();expect(f.fetcher).not.toHaveBeenCalled();
  });
  it('requires one explicit company and the reviewed capability before staging activation',async()=>{
    expect(()=>parseMonitorArgs(['configure','--slug','../other'])).toThrow();const f=fixture();
    await expect(runMonitorSetup(['enable','--slug','synthetic','--apply'],{...f,manifest:{monitorEnabled:false}})).rejects.toThrow('still off');expect(f.hosting).not.toHaveBeenCalled();
  });
  it('refuses mismatched app/database identities before Vault access',async()=>{
    const f=fixture();f.hosting.mockImplementation(async path=>path.endsWith('/env')?{envs:[]}:{id:'project-synthetic',name:company.hosting});
    await expect(runMonitorSetup(['configure','--slug','synthetic','--apply'],f)).rejects.toThrow('bindings do not agree');expect(f.sql).not.toHaveBeenCalled();
  });
  it('stages encrypted credentials and a dormant scheduler without exposing a value',async()=>{
    const f=fixture();expect(await runMonitorSetup(['configure','--slug','synthetic','--apply'],f)).toMatchObject({scheduled:false,stagedEnabled:false});
    expect(f.hosting).toHaveBeenCalledWith(expect.stringContaining('upsert=true'),expect.objectContaining({body:expect.arrayContaining([expect.objectContaining({key:'ADS_MONITOR_SECRET',type:'encrypted'})])}));
    expect(f.sql.mock.calls.at(-1)[1]).toContain("'ads_monitor_enabled'");expect(f.log.mock.calls.flat().join(' ')).not.toContain('synthetic-secret-never-print');
  });
  it('does not enable cron before the deployed authenticated check succeeds',async()=>{
    const f=fixture();f.fetcher.mockResolvedValue(new Response('',{status:503}));
    await expect(runMonitorSetup(['enable','--slug','synthetic','--apply'],f)).rejects.toThrow('not ready');expect(f.sql).toHaveBeenCalledTimes(1);
  });
  it('enables only after a real deployed tick, and keeps secret values out of results and logs',async()=>{
    const f=fixture();const result=await runMonitorSetup(['enable','--slug','synthetic','--apply'],f);
    expect(result).toEqual({applied:true,scheduled:true,checked:1,failed:0});expect(f.fetcher).toHaveBeenCalledTimes(1);expect(f.sql).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(result)+JSON.stringify(f.log.mock.calls)).not.toContain('synthetic-secret-never-print');
  });
});
