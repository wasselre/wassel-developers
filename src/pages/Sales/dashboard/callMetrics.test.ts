import { describe, expect, it } from 'vitest';
import type { AppRecord } from '@/types';
import { agentUnansweredRate, answeredBreakdown, duringServiceHours, setServiceWindows, evaluate, filterCalls, EMPTY_FILTERS, heatCell, inRange, makeBins, makeRange, outcomeSummary, phoneKey, precedingRange, presetRange, readCall, unansweredBreakdown, visibleCallRecord } from './callMetrics';

let sequence=0;
const call=(data:Record<string,unknown>={})=>{
  const state=data.maqsam_state??'serviced',connected=['serviced','completed'].includes(String(state));
  return readCall({id:String(++sequence),model_id:'calls',data:{call_time:'2026-10-07T10:00:00Z',direction:'inbound',maqsam_state:'serviced',maqsam_caller:'+966500000001',maqsam_handling_seconds:connected?90:['ringing','unknown','new_provider_state'].includes(String(state))?undefined:null,maqsam_ringing_seconds:connected||state==='abandoned'?4:0,...data}}as AppRecord);
};
describe('Calls dashboard evidence and calculations',()=>{
  it('mirrors total, work-hours and outside-hours rates with separate exact inbound and ringing denominators',()=>{
    const rows=[
      call({call_time:'2026-10-07T05:00:00Z',maqsam_ringing_seconds:0}),
      call({maqsam_handling_seconds:0,maqsam_ringing_seconds:5}),
      call({maqsam_state:'dropped'}),
      call({call_time:'2026-10-07T04:59:59Z'}),
      call({maqsam_state:'abandoned',call_time:'2026-10-07T13:00:00Z'}),
      call({maqsam_state:'dropped',call_time:'2026-10-07T14:00:00Z'}),
      call({maqsam_state:'abandoned',call_time:'invalid'}),
      call({maqsam_handling_seconds:undefined,call_time:'2026-10-07T14:00:00Z'}),
      call({direction:'outbound',call_time:'2026-10-07T14:00:00Z'}),
      call({direction:'campaign',maqsam_handling_seconds:0}),
    ];
    const answered=outcomeSummary(rows,'answered'), missed=outcomeSummary(rows,'unanswered');
    expect(answered.totalShare).toMatchObject({value:25,denominator:rows.slice(0,8),matched:[rows[0],rows[3]]});
    expect(missed.totalShare.value).toBe(62.5);
    expect(answered.workingHours.rate).toEqual(evaluate('answerRate',rows));
    expect(answered.workingHours.afterRingingRate).toEqual(evaluate('agentAnswerRate',rows));
    expect(missed.workingHours.afterRingingRate).toEqual(agentUnansweredRate(rows));
    expect(answered.outsideHours.total.calls).toEqual([rows[3]]);
    expect(missed.outsideHours.total.calls).toEqual([rows[4],rows[5]]);
    expect(answered.outsideHours.rate).toMatchObject({value:25,denominator:rows.slice(3,6).concat(rows[7]!),matched:[rows[3]]});
    expect(missed.outsideHours.rate.value).toBe(50);
    expect(answered.outsideHours.afterRingingRate).toMatchObject({denominator:[rows[3],rows[4],rows[7]],matched:[rows[3]]});
    expect(missed.outsideHours.afterRingingRate).toMatchObject({denominator:[rows[3],rows[4],rows[7]],matched:[rows[4]]});
    expect(answered.outsideHours.afterRingingRate.value).toBeCloseTo(100/3);
    expect(missed.outsideHours.afterRingingRate.value).toBeCloseTo(100/3);
    const relabelled=rows.map(c=>readCall({...c.record,data:{...c.record.data,maqsam_state:'out_of_hours'}}));
    for(const outcome of ['answered','unanswered'] as const) {
      const original=outcomeSummary(rows,outcome), changed=outcomeSummary(relabelled,outcome);
      expect(changed.total.value).toBe(original.total.value);
      expect(changed.workingHours.rate.value).toBe(original.workingHours.rate.value);
      expect(changed.outsideHours.rate.value).toBe(original.outsideHours.rate.value);
      expect(changed.outsideHours.afterRingingRate.value).toBe(original.outsideHours.afterRingingRate.value);
      expect(outcomeSummary(rows.slice(0,8),outcome)).toEqual(original);
    }
  });
  it('keeps missing start times in total only and empty or hidden timing summaries unavailable',()=>{
    const missingTime=call({call_time:'invalid'});
    const hidden=readCall(visibleCallRecord(missingTime.record,new Set(['call_time','direction','maqsam_state'])));
    for(const outcome of ['answered','unanswered'] as const) {
      const summary=outcomeSummary([missingTime],outcome);
      expect(summary.workingHours.rate.value).toBeNull();
      expect(summary.outsideHours.rate.value).toBeNull();
      expect(summary.outsideHours.afterRingingRate.value).toBeNull();
      expect(outcomeSummary([],outcome).totalShare.value).toBeNull();
      expect(outcomeSummary([hidden],outcome).total.value).toBe(0);
    }
    expect(outcomeSummary([missingTime],'answered').total.value).toBe(1);
  });
  it('matches the after-ringing reason to raw in-hours missed ringing evidence and puts all outside stages in one row',()=>{
    const rows=[
      call({maqsam_state:'out_of_hours',maqsam_handling_seconds:0,maqsam_ringing_seconds:5,call_time:'2026-10-07T05:00:00Z'}),
      call({maqsam_state:'dropped',maqsam_handling_seconds:0,maqsam_ringing_seconds:3,call_time:'2026-10-07T12:59:59Z'}),
      call({maqsam_state:'abandoned',maqsam_ringing_seconds:0}),
      call({maqsam_state:'abandoned',maqsam_ringing_seconds:null}),
      call({maqsam_state:'abandoned',call_time:'invalid'}),
      call({maqsam_state:'abandoned',call_time:'2026-10-07T13:00:00Z'}),
      call({maqsam_state:'dropped',call_time:'2026-10-07T04:59:59Z'}),
      call({maqsam_state:'failed',call_time:'2026-10-07T14:00:00Z'}),
      call({maqsam_state:'dropped'}),
      call({direction:'outbound',maqsam_handling_seconds:0,maqsam_ringing_seconds:5}),
      call({direction:'campaign',maqsam_handling_seconds:0,maqsam_ringing_seconds:5}),
      call(),
    ];
    const breakdown=unansweredBreakdown(rows);
    const ringing=breakdown.reasons.find(r=>r.reason==='after_ringing')!;
    expect(ringing.count.calls).toEqual([rows[0],rows[1]]);
    expect(ringing.count.calls).toEqual(agentUnansweredRate(rows).matched);
    expect(ringing.share).toMatchObject({value:2/9*100,denominator:rows.slice(0,9),matched:rows.slice(0,2)});
    expect(ringing.allShare.value).toBe(20);
    expect(breakdown.reasons.find(r=>r.reason==='out_of_hours')?.count.calls).toEqual(rows.slice(5,8));
    expect(breakdown.reasons.find(r=>r.reason==='other')?.count.calls).toEqual(rows.slice(2,5));
    expect(breakdown.reasons.find(r=>r.reason==='dropped')?.count.calls).toEqual([rows[8]]);
    expect(new Set(breakdown.reasons.flatMap(r=>r.count.calls)).size).toBe(9);
    expect(breakdown.reasons.reduce((sum,r)=>sum+r.count.calls.length,0)).toBe(9);
  });
  it('counts known unanswered after positive ringing within actual work hours, independent of provider labels',()=>{
    const rows=[
      call(),
      call({maqsam_state:'out_of_hours',maqsam_handling_seconds:null,maqsam_ringing_seconds:5}),
      call({maqsam_state:'serviced',maqsam_handling_seconds:0,maqsam_ringing_seconds:6}),
      call({maqsam_state:'abandoned',maqsam_ringing_seconds:0,maqsam_waiting_seconds:60}),
      call({maqsam_state:'abandoned',maqsam_ringing_seconds:3,call_time:'2026-10-07T05:00:00Z'}),
      call({maqsam_state:'abandoned',maqsam_ringing_seconds:3,call_time:'2026-10-07T13:00:00Z'}),
      call({direction:'outbound',maqsam_handling_seconds:0,maqsam_ringing_seconds:4}),
      call({direction:'campaign',maqsam_handling_seconds:0,maqsam_ringing_seconds:4}),
      call({maqsam_handling_seconds:undefined,maqsam_ringing_seconds:4}),
    ];
    const result=agentUnansweredRate(rows), denominator=[rows[0],rows[1],rows[2],rows[4],rows[8]];
    expect(result).toMatchObject({value:60,calls:denominator,denominator,matched:[rows[1],rows[2],rows[4]]});
    expect(result.denominator).toEqual(evaluate('agentAnswerRate',rows).denominator);
    expect(result.value!+evaluate('agentAnswerRate',rows).value!).toBe(80); // Unknown handling is not fabricated as missed.
    const relabelled=rows.map(c=>readCall({...c.record,data:{...c.record.data,maqsam_state:'new_provider_state'}}));
    expect(agentUnansweredRate(relabelled).matched?.map(c=>c.record.id)).toEqual(result.matched?.map(c=>c.record.id));
    expect(agentUnansweredRate([]).value).toBeNull();
    const hidden=readCall(visibleCallRecord(rows[1]!.record,new Set(['direction','call_time','maqsam_state','maqsam_ringing_seconds'])));
    expect(agentUnansweredRate([hidden])).toMatchObject({value:0,matched:[]});
  });
  it('groups raw answered evidence by actual clock and keeps both outcome header shares over inbound calls only',()=>{
    const rows=[
      call({maqsam_state:'out_of_hours',maqsam_handling_seconds:20,call_time:'2026-10-07T05:00:00Z'}),
      call({maqsam_state:'abandoned',maqsam_handling_seconds:30,call_time:'2026-10-07T12:59:59Z'}),
      call({call_time:'2026-10-07T13:00:00Z'}),call({call_time:'invalid'}),
      call({maqsam_handling_seconds:0}),call({maqsam_handling_seconds:null}),
      call({direction:'outbound'}),call({maqsam_handling_seconds:undefined}),
    ];
    const answered=answeredBreakdown(rows), unanswered=unansweredBreakdown(rows);
    expect(answered.total).toEqual(evaluate('answeredInbound',rows));
    expect(answered.periods.map(p=>[p.period,p.count.value])).toEqual([['working_hours',2],['outside_hours',1],['unknown',1]]);
    expect(answered.periods.flatMap(p=>p.count.calls)).toEqual(rows.slice(0,4));
    const incoming=rows.filter(c=>c.direction==='inbound');
    expect(answered.totalShare).toMatchObject({value:4/7*100,calls:incoming,denominator:incoming,matched:rows.slice(0,4)});
    expect(unanswered.totalShare).toMatchObject({value:2/7*100,calls:incoming,denominator:incoming,matched:rows.slice(4,6)});
    for(const period of answered.periods) {
      expect(period.share).toMatchObject({value:period.count.calls.length/4*100,denominator:answered.total.calls,matched:period.count.calls});
      expect(period.allShare).toMatchObject({value:period.count.calls.length/7*100,denominator:incoming,matched:period.count.calls});
    }
  });
  it('leaves outcome header shares unavailable for empty ranges and does not recover hidden raw timing',()=>{
    for(const outcome of [answeredBreakdown,unansweredBreakdown]) {
      expect(outcome([]).total.value).toBe(0);
      expect(outcome([]).totalShare).toMatchObject({value:null,denominator:[],matched:[]});
    }
    const hidden=readCall(visibleCallRecord(call().record,new Set(['direction','call_time','maqsam_state'])));
    expect(answeredBreakdown([hidden]).total.value).toBe(0);
    expect(unansweredBreakdown([hidden]).total.value).toBe(0);
  });
  it('keeps every outcome-card percentage and its evidence unchanged when outbound or campaign calls are added',()=>{
    const incoming=[call(),call({maqsam_state:'abandoned'}),call({maqsam_state:'dropped'}),call({call_time:'2026-10-07T13:00:00Z'})];
    const outgoing=['outbound','campaign','unknown'].flatMap(direction=>Array.from({length:5},()=>call({direction})));
    for(const outcome of [answeredBreakdown,unansweredBreakdown]) {
      expect(outcome([...incoming,...outgoing])).toEqual(outcome(incoming));
      expect(outcome(outgoing).totalShare).toMatchObject({value:null,denominator:[],matched:[]});
    }
    expect(answeredBreakdown(incoming).totalShare.value!+unansweredBreakdown(incoming).totalShare.value!).toBe(100);
    expect(evaluate('outbound',[...incoming,...outgoing]).value).toBe(10);
  });
  it('partitions unanswered inbound calls once, with actual outside-hours timing first and exact shares',()=>{
    const rows=[call({maqsam_state:'abandoned'}),call({maqsam_state:'abandoned',call_time:'2026-10-07T14:00:00Z'}),call({maqsam_state:'dropped'}),call({maqsam_state:'out_of_hours'}),call({maqsam_state:'failed'}),call(),call({call_time:'2026-10-07T14:00:00Z'}),call({direction:'outbound',maqsam_state:'abandoned'}),call({maqsam_state:'ringing'}),call({maqsam_state:'unknown'})];
    const breakdown=unansweredBreakdown(rows);
    expect(breakdown.total).toMatchObject({value:5,calls:rows.slice(0,5)});
    expect(breakdown.total).toEqual(evaluate('unansweredInbound',rows));
    expect(breakdown.reasons.map(r=>[r.reason,r.count.value,r.share.value])).toEqual([['after_ringing',1,20],['dropped',1,20],['out_of_hours',1,20],['other',2,40]]);
    expect(new Set(breakdown.reasons.flatMap(r=>r.count.calls))).toEqual(new Set(rows.slice(0,5)));
    expect(breakdown.reasons.reduce((sum,r)=>sum+r.count.calls.length,0)).toBe(5);
    for(const reason of breakdown.reasons) {
      expect(reason.share).toMatchObject({calls:breakdown.total.calls,denominator:breakdown.total.calls,matched:reason.count.calls});
      const incoming=rows.filter(c=>c.direction==='inbound');
      expect(reason.allShare).toMatchObject({calls:incoming,denominator:incoming,matched:reason.count.calls,value:reason.count.calls.length/incoming.length*100});
    }
  });
  it('keeps empty unanswered counts zero and shares unavailable without inventing a denominator',()=>{
    const breakdown=unansweredBreakdown([call(),call({maqsam_state:'ringing'})]);
    expect(breakdown.total.value).toBe(0);
    expect(breakdown.reasons.map(r=>[r.reason,r.count.value,r.share.value])).toEqual([['after_ringing',0,null],['dropped',0,null],['out_of_hours',0,null]]);
  });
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
  it('includes every in-hours inbound call regardless of provider labels and keeps exact rate evidence',()=>{
    const rows=['serviced','abandoned','dropped','out_of_hours','ringing','new_provider_state'].map(maqsam_state=>call({maqsam_state}));
    const rate=evaluate('answerRate',rows);
    expect(rate.value).toBeCloseTo(100/6);
    expect(rate.calls).toEqual(rows);
    expect(rate.denominator).toEqual(rate.calls);
    expect(rate.matched).toEqual([rows[0]]);
    expect(evaluate('answerRateAll',rows).value).toBeCloseTo(100/6);
    expect(evaluate('outboundRate',[...rows,call({direction:'outbound',maqsam_state:'completed'}),call({direction:'outbound',maqsam_state:'busy'})]).value).toBe(50);
    expect(evaluate('answerRate',[]).value).toBeNull();
  });
  it('applies the Riyadh 8 AM inclusive and 4 PM exclusive call-start boundaries',()=>{
    const rows=['2026-10-07T04:59:59Z','2026-10-07T05:00:00Z','2026-10-07T12:59:59Z','2026-10-07T13:00:00Z','2026-10-07T20:30:00Z','invalid'].map(call_time=>call({call_time}));
    expect(rows.map(duringServiceHours)).toEqual([false,true,true,false,false,false]);
    const rate=evaluate('answerRate',rows);
    expect(rate).toMatchObject({value:100,calls:[rows[1],rows[2]],matched:[rows[1],rows[2]],denominator:[rows[1],rows[2]]});
    expect(evaluate('providerAnswerRate',rows).calls).toEqual(rows);
  });
  it('uses the configured coverage windows when they are loaded',()=>{
    const rows=['2026-10-09T09:00:00Z','2026-10-09T13:30:00Z','2026-10-09T19:30:00Z','2026-10-09T20:00:00Z'].map(call_time=>call({call_time}));
    // Friday: no customer service; sales 16:00–22:00 Riyadh (13:00–19:00Z) plus a second evening window.
    setServiceWindows([{start:Date.parse('2026-10-09T19:30:00Z'),end:Date.parse('2026-10-09T19:45:00Z')},{start:Date.parse('2026-10-09T13:00:00Z'),end:Date.parse('2026-10-09T19:00:00Z')}]);
    try { expect(rows.map(duringServiceHours)).toEqual([false,true,true,false]); }
    finally { setServiceWindows(null); }
    expect(duringServiceHours(rows[0]!)).toBe(true);
  });
  it('keeps agent-stage and staffed rates distinct, with exact clickable evidence cohorts',()=>{
    const rows=[call(),call({maqsam_state:'abandoned'}),call({maqsam_state:'dropped'}),call({maqsam_state:'out_of_hours'}),call({call_time:'2026-10-07T13:00:00Z'}),call({maqsam_state:'abandoned',call_time:'2026-10-07T14:00:00Z'}),call({direction:'outbound'}),call({maqsam_state:'ringing'})];
    const eligible=[...rows.slice(0,4),rows[7]];
    expect(evaluate('answerRate',rows)).toMatchObject({value:20,calls:eligible,matched:[rows[0]],denominator:eligible});
    expect(evaluate('agentAnswerRate',rows)).toMatchObject({value:50,calls:rows.slice(0,2),matched:[rows[0]],denominator:rows.slice(0,2)});
    expect(evaluate('providerAnswerRate',rows)).toMatchObject({value:40,calls:[...rows.slice(0,3),rows[4],rows[5]],matched:[rows[0],rows[4]]});
    expect(evaluate('inHoursAbandoned',rows)).toMatchObject({value:1,calls:[rows[1]]});
    expect(evaluate('agentAnswerRate',[rows[2]!]).value).toBeNull();
  });
  it('counts outside demand from actual timestamps without provider closed-label overrides',()=>{
    const rows=[call({maqsam_state:'out_of_hours'}),call({maqsam_state:'out_of_hours',call_time:'2026-10-07T14:00:00Z'}),call({maqsam_state:'abandoned',call_time:'2026-10-07T14:00:00Z'}),call({call_time:'2026-10-07T13:00:00Z'}),call({call_time:'invalid'}),call({direction:'outbound',call_time:'2026-10-07T14:00:00Z'})];
    expect(evaluate('outOfHours',rows)).toMatchObject({value:3,calls:rows.slice(1,4)});
    expect(evaluate('providerOutOfHours',rows)).toMatchObject({value:2,calls:rows.slice(0,2)});
    expect(evaluate('hoursMismatch',rows)).toMatchObject({value:2,calls:rows.slice(2,4)});
  });
  it('counts long in-hours abandoned waits without substituting missing timing or answered calls',()=>{
    const rows=[59,60,61,null,0].map(maqsam_waiting_seconds=>call({maqsam_state:'abandoned',maqsam_waiting_seconds}));
    rows.push(call({maqsam_waiting_seconds:90}),call({maqsam_state:'abandoned',maqsam_waiting_seconds:120,call_time:'2026-10-07T14:00:00Z'}));
    expect(evaluate('longAbandoned',rows)).toMatchObject({value:2,calls:[rows[1],rows[2]]});
    expect(evaluate('inHoursAbandoned',rows)).toMatchObject({value:5,calls:rows.slice(0,5)});
  });
  it('reproduces audited aggregate cohorts without embedding business records',()=>{
    const groups=[['serviced',284,true],['abandoned',261,true],['dropped',115,true],['out_of_hours',67,true],['serviced',19,false],['abandoned',178,false],['dropped',74,false],['out_of_hours',143,false]] as const;
    const rows=groups.flatMap(([maqsam_state,n,within])=>Array.from({length:n},(_,i)=>call({maqsam_state,maqsam_handling_seconds:maqsam_state==='serviced'?(within&&i===0?0:90):null,maqsam_ringing_seconds:maqsam_state==='serviced'||(maqsam_state==='abandoned'&&i>=(within?23:3))?4:0,call_time:within?'2026-10-07T10:00:00Z':'2026-10-07T14:00:00Z'})));
    expect(rows).toHaveLength(1141);
    expect(evaluate('providerAnswerRate',rows).value).toBeCloseTo(303/931*100);
    expect(evaluate('answeredInbound',rows).value).toBe(302);
    expect(evaluate('answerRate',rows).value).toBeCloseTo(283/727*100);
    expect(evaluate('agentAnswerRate',rows).value).toBeCloseTo(283/522*100);
    expect(agentUnansweredRate(rows)).toMatchObject({value:239/522*100});
    expect(agentUnansweredRate(rows).matched).toHaveLength(239);
    expect(agentUnansweredRate(rows).denominator).toHaveLength(522);
    expect(evaluate('outOfHours',rows)).toMatchObject({value:414});
    expect(evaluate('hoursMismatch',rows)).toMatchObject({value:271});
    expect(evaluate('inHoursAbandoned',rows)).toMatchObject({value:261});
    const breakdown=unansweredBreakdown(rows);
    expect(breakdown.total.value).toBe(839);
    expect(breakdown.reasons.map(r=>r.count.value)).toEqual([239,115,395,90]);
    expect(breakdown.reasons.find(r=>r.reason==='after_ringing')?.count.calls).toEqual(agentUnansweredRate(rows).matched);
    expect(breakdown.reasons.reduce((sum,r)=>sum+r.share.value!,0)).toBeCloseTo(100);
  });
  it('uses 8 AM inclusive and 4 PM exclusive for unanswered reasons regardless of labels, without overlap',()=>{
    const rows=[
      call({call_time:'2026-10-07T04:59:59Z',maqsam_state:'abandoned'}),
      call({call_time:'2026-10-07T05:00:00Z',maqsam_state:'out_of_hours'}),
      call({call_time:'2026-10-07T12:59:59Z',maqsam_state:'dropped'}),
      call({call_time:'2026-10-07T13:00:00Z',maqsam_state:'abandoned'}),
      call({call_time:'2026-10-07T14:00:00Z',maqsam_state:'dropped'}),
      call({call_time:'invalid',maqsam_state:'out_of_hours'}),
      call({call_time:'2026-10-07T14:00:00Z',maqsam_state:'out_of_hours',maqsam_handling_seconds:30}),
    ];
    const breakdown=unansweredBreakdown(rows);
    expect(breakdown.total.value).toBe(6);
    expect(breakdown.reasons.find(r=>r.reason==='out_of_hours')?.count.calls).toEqual([rows[0],rows[3],rows[4]]);
    expect(breakdown.reasons.find(r=>r.reason==='after_ringing')?.count.calls).toEqual([]);
    expect(breakdown.reasons.find(r=>r.reason==='dropped')?.count.calls).toEqual([rows[2]]);
    expect(breakdown.reasons.find(r=>r.reason==='other')?.count.calls).toEqual([rows[1],rows[5]]);
    expect(breakdown.reasons.flatMap(r=>r.count.calls)).toHaveLength(6);
    const relabelled=rows.map(c=>readCall({...c.record,data:{...c.record.data,maqsam_state:'out_of_hours'}}));
    expect(unansweredBreakdown(relabelled).reasons.find(r=>r.reason==='out_of_hours')?.count.calls.map(c=>c.record.id)).toEqual([rows[0],rows[3],rows[4]].map(c=>c!.record.id));
  });
  it('uses handling and ringing evidence even when labels contradict it, without counting duration or metadata as answers',()=>{
    const rows=[call({maqsam_state:'out_of_hours',maqsam_handling_seconds:12,maqsam_ringing_seconds:0}),call({maqsam_state:'serviced',maqsam_handling_seconds:0}),call({maqsam_state:'completed',maqsam_handling_seconds:null,maqsam_ringing_seconds:0,duration_seconds:100,maqsam_agents:'Agent'}),call({maqsam_state:'abandoned',maqsam_handling_seconds:30}),call({maqsam_state:'dropped',maqsam_handling_seconds:undefined})];
    expect(evaluate('answeredInbound',rows)).toMatchObject({value:2,calls:[rows[0],rows[3]]});
    expect(evaluate('answerRate',rows)).toMatchObject({value:40,denominator:rows,matched:[rows[0],rows[3]]});
    expect(evaluate('agentAnswerRate',rows)).toMatchObject({value:2/3*100,calls:[rows[0],rows[1],rows[3]]});
    const breakdown=unansweredBreakdown(rows);
    expect(breakdown.total).toMatchObject({value:2,calls:[rows[1],rows[2]]});
    expect(breakdown.reasons.find(r=>r.reason==='after_ringing')?.count.calls).toEqual([rows[1]]);
    expect(breakdown.reasons.find(r=>r.reason==='other')?.count.calls).toEqual([rows[2]]);
    const relabelled=rows.map(c=>readCall({...c.record,data:{...c.record.data,maqsam_state:'completely_different'}}));
    for(const metric of ['answeredInbound','answerRate','agentAnswerRate','answerRateAll','unansweredInbound']as const) expect(evaluate(metric,relabelled).value).toBe(evaluate(metric,rows).value);
  });
  it('does not invent unanswered evidence from hidden, omitted or invalid handling data',()=>{
    const hidden=readCall(visibleCallRecord(call().record,new Set(['direction','call_time','maqsam_state'])));
    for(const maqsam_handling_seconds of [undefined,'invalid',-1]) expect(evaluate('unansweredInbound',[call({maqsam_handling_seconds})]).value).toBe(0);
    expect(evaluate('unansweredInbound',[hidden]).value).toBe(0);
    const zero=call({maqsam_handling_seconds:0,maqsam_ringing_seconds:0});
    expect(unansweredBreakdown([zero]).reasons.find(r=>r.reason==='other')?.allShare.value).toBe(100);
    expect(unansweredBreakdown([]).reasons.every(r=>r.allShare.value===null)).toBe(true);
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
  it('marks the team test phones in any format, inbound or outbound, and nothing else',()=>{
    expect(call({maqsam_caller:'0554446109'}).isTest).toBe(true);
    expect(call({maqsam_caller:'+966583947511'}).isTest).toBe(true);
    expect(call({direction:'outbound',maqsam_state:'completed',maqsam_callee:'00966554446109'}).isTest).toBe(true);
    expect(call({maqsam_caller:'+966500000001'}).isTest).toBe(false);
    expect(call({maqsam_caller:null,customer_phone:null}).isTest).toBe(false);
  });
});
