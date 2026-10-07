import { expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AppModel } from '@/types';
import { loadCalls } from './loadCalls';

const model={id:'calls',is_hardcoded:false}as AppModel;
function client(pages:Array<{data:unknown[];count?:number|null;error?:unknown}>) {
  const cursors:string[]=[];
  const from=vi.fn(()=>{
    const page=pages.shift();
    const query:Record<string,unknown>={then:(resolve:(v:unknown)=>void)=>resolve({count:null,error:null,...page})};
    for(const method of ['select','eq','order','limit','abortSignal'])query[method]=vi.fn(()=>query);
    query.gt=vi.fn((_key:string,value:string)=>{cursors.push(value);return query;});
    return query;
  });
  return {value:{from}as unknown as SupabaseClient,from,cursors};
}
it('loads beyond the default 1000-row cap using advancing ID pages',async()=>{
  const rows=Array.from({length:1293},(_,i)=>({id:String(i).padStart(5,'0'),model_id:'calls',data:{}}));
  const mock=client([{data:rows.slice(0,500),count:1293},{data:rows.slice(500,1000)},{data:rows.slice(1000)}]);
  expect(await loadCalls(mock.value,model,new AbortController().signal)).toEqual(rows);
  expect(mock.cursors).toEqual(['00499','00999']);
  expect(mock.from.mock.calls.every(args=>args[0]==='records')).toBe(true);
});
it('fails rather than displaying incomplete values after a later page fails',async()=>{
  const mock=client([{data:Array.from({length:500},(_,i)=>({id:String(i)})),count:800},{data:[],error:Error('page denied')}]);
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
