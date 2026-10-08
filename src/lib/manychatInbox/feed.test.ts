import { describe, expect, it } from 'vitest';
import { createContactFeed, type ContactFeedState } from './feed';
import { chatDay, chatListTime, lastMessageText } from './presentation';
const batch = (offset: number, size = 60) => Array.from({length:size},(_,i)=>({id:String(offset+i),text:'old'}));
describe('continuous conversation feed',()=>{
  it('appends later batches without replacing the conversations already loaded',async()=>{
    let state:ContactFeedState<{id:string;text:string}>;
    const feed=createContactFeed(async offset=>batch(offset,offset<120?60:15),row=>row.id,s=>{state=s;});
    await feed.refresh();await feed.loadMore();await feed.loadMore();
    expect(state!.rows).toHaveLength(135);expect(state!.rows[0]!.id).toBe('0');expect(state!.rows.at(-1)!.id).toBe('134');expect(state!.more).toBe(false);
  });
  it('ignores late replies after search/filter changes dispose the old feed',async()=>{
    let finish!:(rows:{id:string}[])=>void;const published:ContactFeedState<{id:string}>[]=[];
    const feed=createContactFeed(()=>new Promise(resolve=>{finish=resolve;}),row=>row.id,s=>published.push(s));
    const pending=feed.refresh();feed.dispose();finish([{id:'wrong-filter'}]);await pending;
    expect(published).toHaveLength(1);expect(published[0]!.rows).toEqual([]);
  });
  it('coalesces duplicate scroll triggers and retries failures at the same offset',async()=>{
    let fail=true,requests=0;let state:ContactFeedState<{id:string;text:string}>;
    const offsets:number[]=[];
    const feed=createContactFeed(async offset=>{requests++;offsets.push(offset);if(offset&&fail)throw Error('offline');return batch(offset);},row=>row.id,s=>{state=s;});
    await feed.refresh();await Promise.all([feed.loadMore(),feed.loadMore()]);expect(requests).toBe(2);expect(state!.rows).toHaveLength(60);expect(state!.error).toBe(true);
    fail=false;await feed.loadMore();expect(offsets).toEqual([0,60,60]);expect(state!.rows).toHaveLength(120);
  });
  it('refreshes newest previews without dropping older loaded conversations or duplicating overlaps',async()=>{
    let fresh=false;let state:ContactFeedState<{id:string;text:string}>;
    const feed=createContactFeed(async offset=>fresh&&offset===0?[{id:'new',text:'new message'},...batch(0,59).map(r=>({...r,text:'updated'}))]:batch(offset),row=>row.id,s=>{state=s;});
    await feed.refresh();await feed.loadMore();fresh=true;await feed.refresh();
    expect(state!.rows).toHaveLength(121);expect(state!.rows[0]!.id).toBe('new');expect(state!.rows.find(r=>r.id==='0')!.text).toBe('updated');expect(state!.rows.some(r=>r.id==='119')).toBe(true);
  });
});
describe('chat row presentation',()=>{
  const now=new Date('2026-10-08T06:00:00Z');
  it('shows actual outgoing text and meaningful attachment previews',()=>{
    expect(lastMessageText({text:'  I will\nsend it now. ',direction:'out',at:now.toISOString(),kind:'text'},false)).toBe('You: I will send it now.');
    expect(lastMessageText({text:'',direction:'in',at:now.toISOString(),kind:'image'},true)).toBe('صورة');
    expect(lastMessageText(null,false)).toBe('No messages yet');
  });
  it('uses Riyadh calendar days and compact times, not contact activity timestamps',()=>{
    expect(chatDay('2026-10-07T22:30:00Z',false,now)).toBe('Today');
    expect(chatDay('2026-10-07T20:30:00Z',false,now)).toBe('Yesterday');
    expect(chatListTime('2026-10-08T06:00:00Z',false,now)).toBe('09:00');
    expect(chatListTime(null,false,now)).toBe('');
  });
});
