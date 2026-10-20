import { expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AppModel, AppRecord } from '@/types';
import { CALL_FIELDS, loadCalls, withoutIgnoredCalls } from './loadCalls';

const model={id:'calls',is_hardcoded:false}as AppModel;
function client(pages:Array<{data:unknown[];count?:number|null;error?:unknown}>) {
  const cursors:string[]=[],selects:string[]=[];
  const from=vi.fn(()=>{
    const page=pages.shift();
    const query:Record<string,unknown>={then:(resolve:(v:unknown)=>void)=>resolve({count:null,error:null,...page})};
    for(const method of ['eq','order','limit','abortSignal'])query[method]=vi.fn(()=>query);
    query.select=vi.fn((columns:string)=>{selects.push(columns);return query;});
    query.gt=vi.fn((_key:string,value:string)=>{cursors.push(value);return query;});
    return query;
  });
  return {value:{from}as unknown as SupabaseClient,from,cursors,selects};
}
it('loads beyond the default 1000-row cap using advancing ID pages',async()=>{
  const rows=Array.from({length:2293},(_,i)=>({id:String(i).padStart(5,'0'),model_id:'calls'}));
  const mock=client([{data:rows.slice(0,1000),count:2293},{data:rows.slice(1000,2000)},{data:rows.slice(2000)}]);
  expect((await loadCalls(mock.value,model,new AbortController().signal)).map(r=>r.id)).toEqual(rows.map(r=>r.id));
  expect(mock.cursors).toEqual(['00999','01999']);
  expect(mock.from.mock.calls.every(args=>args[0]==='records')).toBe(true);
});
it('fails rather than displaying incomplete values after a later page fails',async()=>{
  const mock=client([{data:Array.from({length:1000},(_,i)=>({id:String(i)})),count:1800},{data:[],error:Error('page denied')}]);
  await expect(loadCalls(mock.value,model,new AbortController().signal)).rejects.toThrow('page denied');
});
it('detects a history changing size while loading',async()=>{
  const mock=client([{data:[{id:'1'}],count:2}]);
  await expect(loadCalls(mock.value,model,new AbortController().signal)).rejects.toThrow('changed while loading');
});
it('refuses an unsupported storage change and never guesses another table',async()=>{
  const mock=client([]);
  await expect(loadCalls(mock.value,{...model,is_hardcoded:true},new AbortController().signal)).rejects.toThrow('storage has changed');
  expect(mock.from).not.toHaveBeenCalled();
});
it('reads only dashboard fields, never the raw payload or transcript',async()=>{
  const mock=client([{data:[{id:'a',model_id:'calls',created_at:'c',updated_at:'u',created_by_user_id:null,call_time:'2026-10-12T08:00:00Z',maqsam_handling_seconds:null,maqsam_payload:'x'}],count:1}]);
  const [record]=await loadCalls(mock.value,model,new AbortController().signal);
  expect(mock.selects[0]).not.toMatch(/maqsam_payload|maqsam_segments|transcription_text|data,/);
  expect(Object.keys(record!.data)).toEqual([...CALL_FIELDS]);
  expect(record!.data.call_time).toBe('2026-10-12T08:00:00Z');
  // Unanswered inbound needs maqsam_handling_seconds present as null (callMetrics.unanswered).
  expect(Object.prototype.hasOwnProperty.call(record!.data,'maqsam_handling_seconds')).toBe(true);
  expect(record!.data.maqsam_handling_seconds).toBeNull();
});
it('leaves out calls with a «تجاهل» client\'s phone, whatever the field and format', () => {
  const call = (id: string, data: Record<string, unknown>) => ({ id, model_id: 'calls', created_at: '', updated_at: '', data }) as AppRecord;
  const rows = [
    call('in', { direction: 'inbound', maqsam_caller: '+966 50 000 0001', maqsam_callee: '966112502775' }),
    call('out', { direction: 'outbound', maqsam_callee: '0500000001' }),
    call('kept', { direction: 'inbound', maqsam_caller: '966500000002', customer_phone: null }),
    call('field', { customer_phone: '500000001' }),
  ];
  const ignored = { clients: new Set<string>(), phones: new Set(['966500000001']) };
  expect(withoutIgnoredCalls(rows, ignored).map(r => r.id)).toEqual(['kept']);
  expect(withoutIgnoredCalls(rows, { clients: new Set(), phones: new Set() })).toBe(rows);
});
