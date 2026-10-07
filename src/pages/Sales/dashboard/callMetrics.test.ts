import { describe, expect, it } from 'vitest';
import type { AppRecord } from '@/types';
import { evaluate, filterCalls, EMPTY_FILTERS, heatCell, inRange, makeBins, makeRange, phoneKey, precedingRange, presetRange, readCall, visibleCallRecord } from './callMetrics';

let sequence=0;
const call=(data:Record<string,unknown>={})=>readCall({id:String(++sequence),model_id:'calls',data:{call_time:'2026-10-07T10:00:00Z',direction:'inbound',maqsam_state:'serviced',maqsam_caller:'+966500000001',...data}}as AppRecord);
describe('Calls dashboard evidence and calculations',()=>{
  it('removes hidden timing, phone, intelligence and payload fields before analytics or evidence display',()=>{
    const source=call({maqsam_waiting_seconds:99,ai_summary:'private summary',maqsam_payload:{caller:'private phone'},client_link:'private lead'}).record;
    const projected=visibleCallRecord(source,new Set(['call_time','direction','maqsam_state']));
    expect(Object.keys(projected.data).sort()).toEqual(['call_time','direction','maqsam_state']);
    expect(readCall(projected)).toMatchObject({phone:null,wait:null,agents:[]});
    expect(evaluate('avgWait',[readCall(projected)]).value).toBeNull();
    expect(source.data.ai_summary).toBe('private summary');
  });
  it('uses inclusive Riyadh calendar days and excludes the next midnight',()=>{
    const range=makeRange('2026-10-07','2026-10-07')!;
    expect(range.start).toBe(Date.parse('2026-10-06T21:00:00Z'));
    expect(inRange(call({call_time:'2026-10-06T21:00:00Z'}),range)).toBe(true);
    expect(inRange(call({call_time:'2026-10-07T20:59:59Z'}),range)).toBe(true);
    expect(inRange(call({call_time:'2026-10-07T21:00:00Z'}),range)).toBe(false);
    expect(heatCell(call({call_time:'2026-10-06T21:00:00Z'}))).toEqual({day:3,hour:0});
    expect(inRange(call({call_time:'invalid'}),range)).toBe(false);
  });
  it('handles calendar presets, Sunday weeks, leap dates and equal-length comparison',()=>{
    const now=Date.parse('2026-10-07T12:00:00Z');
    expect(presetRange('thisWeek',now)).toMatchObject({from:'2026-10-04',to:'2026-10-07'});
    expect(presetRange('lastWeek',now)).toMatchObject({from:'2026-09-27',to:'2026-10-03'});
    expect(presetRange('lastMonth',now)).toMatchObject({from:'2026-09-01',to:'2026-09-30'});
    expect(presetRange('lastMonth',Date.parse('2024-03-01T00:00:00Z'))).toMatchObject({from:'2024-02-01',to:'2024-02-29'});
    expect(precedingRange(makeRange('2026-10-01','2026-10-07')!)).toMatchObject({from:'2026-09-24',to:'2026-09-30'});
    expect(makeRange('2026-02-29','2026-03-01')).toBeNull();
    expect(makeRange('2026-10-09','2026-10-01')).toBeNull();
  });
  it('shows exact denominator and numerator rows and excludes pending, unknown and outside-hours calls',()=>{
    const rows=['serviced','abandoned','dropped','out_of_hours','ringing','new_provider_state'].map(maqsam_state=>call({maqsam_state}));
    const rate=evaluate('answerRate',rows);
    expect(rate.value).toBeCloseTo(100/3);
    expect(rate.calls).toEqual(rows.slice(0,3));
    expect(rate.denominator).toEqual(rate.calls);
    expect(rate.matched).toEqual([rows[0]]);
    expect(evaluate('answerRateAll',rows).value).toBe(25);
    expect(evaluate('outboundRate',[...rows,call({direction:'outbound',maqsam_state:'completed'}),call({direction:'outbound',maqsam_state:'busy'})]).value).toBe(50);
    expect(evaluate('answerRate',[]).value).toBeNull();
  });
  it('keeps missing timing separate from recorded zero and calculates nearest-rank P95',()=>{
    const rows=[0,'10',null,undefined,'',-1,'invalid',20].map(maqsam_waiting_seconds=>call({maqsam_waiting_seconds}));
    expect(evaluate('avgWait',rows)).toMatchObject({value:10,calls:[rows[0],rows[1],rows[7]]});
    expect(evaluate('p95Wait',rows).value).toBe(20);
    expect(evaluate('avgWait',[call({direction:'outbound',maqsam_waiting_seconds:10})]).value).toBeNull();
    const twenty=Array.from({length:20},(_,i)=>call({maqsam_waiting_seconds:i+1}));
    expect(evaluate('p95Wait',twenty).value).toBe(19);
  });
  it('canonicalizes incoming phone numbers without lead associations and retains all backing calls',()=>{
    expect(phoneKey('0500000001')).toBe('966500000001');
    expect(phoneKey('00966500000001')).toBe('966500000001');
    expect(phoneKey('unknown')).toBeNull();
    const rows=[call(),call({maqsam_caller:'0500000001'}),call({maqsam_caller:'+966500000002'}),call({maqsam_caller:''}),call({direction:'outbound'})];
    expect(evaluate('uniqueCallers',rows)).toMatchObject({value:2,calls:rows.slice(0,3),distinct:true});
    expect(evaluate('repeatCallers',rows)).toMatchObject({value:1,calls:rows.slice(0,2),distinct:true});
    expect(rows.every(c=>!c.record.data.client_link)).toBe(true);
  });
  it('removes a callback candidate only after a later successful call, even outside the selected date range',()=>{
    const missed=call({maqsam_state:'abandoned',call_time:'2026-10-01T10:00:00Z'});
    const failed=call({direction:'outbound',maqsam_state:'no_answer',maqsam_callee:'+966500000001',call_time:'2026-10-02T10:00:00Z'});
    const success=call({direction:'outbound',maqsam_state:'completed',maqsam_callee:'0500000001',call_time:'2026-10-03T10:00:00Z'});
    expect(evaluate('callbacks',[missed],[missed,failed])).toMatchObject({value:1,calls:[missed]});
    expect(evaluate('callbacks',[missed],[missed,failed,success])).toMatchObject({value:0,calls:[]});
    const newerMiss=call({maqsam_state:'dropped',call_time:'2026-10-04T10:00:00Z'});
    expect(evaluate('callbacks',[missed,newerMiss],[missed,success,newerMiss]).calls).toEqual([missed,newerMiss]);
  });
  it('fills zero-count chart periods, clips month edges and refuses silently truncated intervals',()=>{
    const range=makeRange('2026-10-01','2026-10-03')!;
    const rows=[call({call_time:'2026-10-01T12:00:00Z'}),call({call_time:'2026-10-03T12:00:00Z'})];
    const bins=makeBins(rows,range,'day');
    expect(bins.map(b=>evaluate('total',b.calls).value)).toEqual([1,0,1]);
    expect(bins.flatMap(b=>b.calls)).toEqual(rows);
    const months=makeBins([],makeRange('2026-09-15','2026-10-07')!,'month');
    expect(months).toHaveLength(2);
    expect(months[0]!.start).toBe(makeRange('2026-09-15','2026-09-15')!.start);
    expect(months[1]!.end).toBe(makeRange('2026-10-07','2026-10-07')!.end);
    expect(()=>makeBins([],makeRange('2024-01-01','2026-10-07')!,'hour')).toThrow();
  });
  it('filters agent, outcome and unknown sentiment before forming supporting rows',()=>{
    const rows=[call({maqsam_agents:'Ali · a@example.com · 1',sentiment:'positive'}),call({maqsam_state:'abandoned'}),call({sentiment:'negative'})];
    expect(filterCalls(rows,{...EMPTY_FILTERS,agent:'Ali'})).toEqual([rows[0]]);
    expect(filterCalls(rows,{...EMPTY_FILTERS,sentiment:'__unknown',state:'abandoned'})).toEqual([rows[1]]);
  });
});
