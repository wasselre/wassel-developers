import {describe,expect,it} from 'vitest';
import {approveBlocked,bookBlocked,bookUntil,cancelAllowed,cancelBlocked,closeBlocked,monthCloseStage,ownerPaymentStage,payableForThis,proposalAmountProblem,proposalStart,proposeBlocked,reopenBlocked} from './ownerMoneyStages';
import {reconcileIssueHref} from './ReconcileIssues';
import {lastMonth} from './MonthCloseTask';

const flow=(over:Record<string,unknown>={})=>({statement:{id:'s1',closing:'50000.00'},settlement:null,position:{available:'60000',payable:'60000'},can:{settle:true,settle_approve:false,system_owner:false},...over});

describe('owner payment stages', () => {
  it('starts at the proposal with the closing balance filled in', () => {
    expect(ownerPaymentStage(flow())).toBe(1);
    expect(proposalStart(flow())).toEqual({amount:'50000.00',capped:false});
    expect(proposeBlocked(flow())).toBeUndefined();
  });
  it('fills in what can be paid now when that is less, and says why', () => {
    expect(proposalStart(flow({position:{available:'30000.5'}}))).toEqual({amount:'30000.50',capped:true});
    expect(proposalStart(flow({position:{available:0}}))).toEqual({amount:'',capped:true});
    expect(proposeBlocked(flow({position:{available:0}}))?.[1]).toMatch(/Nothing can be paid/);
  });
  it('greys the proposal without the permission, without a balance or without a statement', () => {
    expect(proposeBlocked(flow({can:{settle:false}}))?.[1]).toMatch(/permission to propose/);
    expect(proposeBlocked(flow({statement:{id:'s1',closing:'0'}}))?.[1]).toMatch(/Nothing is owed/);
    expect(proposeBlocked(flow({statement:null}))?.[1]).toMatch(/without a statement/);
  });
  it('checks the typed amount against the statement and what can be paid now, in halalas', () => {
    expect(proposalAmountProblem(flow(),'50000')).toBeUndefined();
    expect(proposalAmountProblem(flow(),'٥٠٠٠٠')).toBeUndefined();
    expect(proposalAmountProblem(flow(),'50000.01')?.[1]).toMatch(/closing balance/);
    expect(proposalAmountProblem(flow({position:{available:'100'}}),'100.01')?.[1]).toMatch(/can be paid/);
    expect(proposalAmountProblem(flow(),'0')?.[1]).toMatch(/positive/);
    expect(proposalAmountProblem(flow(),'1.001')?.[1]).toMatch(/halala/);
  });
  it('lets only someone else holding the approver key approve, a system owner excepted', () => {
    const proposed=flow({settlement:{id:'p1',status:'proposed',proposed_by:'u1'},can:{settle:true,settle_approve:true}});
    expect(ownerPaymentStage(proposed)).toBe(2);
    expect(approveBlocked(proposed,'u1')?.[1]).toMatch(/Someone else approves/);
    expect(approveBlocked(proposed,'u2')).toBeUndefined();
    expect(approveBlocked({...proposed,can:{settle_approve:true,system_owner:true}},'u1')).toBeUndefined();
    expect(approveBlocked({...proposed,can:{settle:true}},'u2')?.[1]).toMatch(/permission to approve/);
    // An approved payment from before is recorded by someone holding the key other than its proposer.
    expect(approveBlocked(flow({settlement:{id:'p1',status:'approved',proposed_by:'u1'},can:{settle_approve:true}}),'u2')).toBeUndefined();
    expect(approveBlocked(flow({settlement:{id:'p1',status:'approved',proposed_by:'u1'},can:{settle_approve:true}}),'u1')?.[1]).toMatch(/Someone else approves/);
    expect(cancelAllowed(proposed)).toBe(true);
  });
  it('stops an approval above what can be paid now for this payment, counting the payment once', () => {
    const waiting=(position:Record<string,unknown>,amount='1000')=>flow({settlement:{id:'p1',status:'proposed',proposed_by:'u1',amount},position,can:{settle_approve:true}});
    // Owed 3,000, nothing held, this 1,000 the only one waiting: 3,000 can be paid for it.
    expect(payableForThis(waiting({payable:'3000',uncollected:'0',reserve:'0',settlements_pending:'1000',available:'2000'}))).toBe('3000.00');
    expect(approveBlocked(waiting({payable:'3000',uncollected:'0',reserve:'0',settlements_pending:'1000',available:'2000'}),'u2')).toBeUndefined();
    // A charge of 2,500 since: 500 can be paid, below the 1,000 proposed (the position's available stops at 0).
    const charged=waiting({payable:'500',uncollected:'0',reserve:'0',settlements_pending:'1000',available:'0'});
    expect(payableForThis(charged)).toBe('500.00');
    expect(approveBlocked(charged,'u2')?.[1]).toMatch(/more than can be paid/);
    expect(payableForThis(flow())).toBeNull();
  });
  it('keeps cancel in view with its reason', () => {
    expect(cancelBlocked(flow())?.[1]).toMatch(/no proposal/);
    expect(cancelBlocked(flow({settlement:{id:'p1',status:'recorded'}}))?.[1]).toMatch(/recorded payment/);
    expect(cancelBlocked(flow({settlement:{id:'p1',status:'proposed'},can:{}}))?.[1]).toMatch(/permission/);
    expect(cancelBlocked(flow({settlement:{id:'p1',status:'proposed'}}))).toBeUndefined();
  });
  it('is done once recorded; a cancelled payment opens the statement again', () => {
    const recorded=flow({settlement:{id:'p1',status:'recorded'}});
    expect(ownerPaymentStage(recorded)).toBe(3);
    expect(cancelAllowed(recorded)).toBe(false);
    expect(ownerPaymentStage(flow({settlement:{id:'p1',status:'cancelled'}}))).toBe(1);
  });
});

describe('month close stages', () => {
  const month=(over:Record<string,unknown>={})=>({period:'2026-11',to:'2026-11-30',today:'2026-12-06',over:true,status:'open',unbooked:{count:0},reconcile:{ok:true},can:{manage:true},...over});
  it('books due rent first, then reconciles, then closes', () => {
    expect(monthCloseStage(month({unbooked:{count:3}}))).toBe(0);
    expect(closeBlocked(month({unbooked:{count:3}}))?.[1]).toMatch(/Book the due rent first/);
    expect(bookBlocked(month({unbooked:{count:3}}))).toBeUndefined();
    expect(monthCloseStage(month({reconcile:{ok:false}}))).toBe(1);
    expect(closeBlocked(month({reconcile:{ok:false}}))?.[1]).toMatch(/differences/);
    expect(monthCloseStage(month())).toBe(2);
    expect(closeBlocked(month())).toBeUndefined();
    expect(monthCloseStage(month({status:'closed'}))).toBe(3);
  });
  it('keeps close greyed with its reason: not ended, no permission, already closed', () => {
    expect(closeBlocked(month({over:false}))?.[1]).toMatch(/after it ends/);
    expect(closeBlocked(month({can:{manage:false}}))?.[1]).toMatch(/permission/);
    expect(closeBlocked(month({status:'closed'}))?.[1]).toMatch(/is closed/);
    expect(bookBlocked(month())?.[1]).toMatch(/nothing waits to be booked/);
    expect(bookBlocked(month({status:'closed',unbooked:{count:2}}))?.[1]).toMatch(/closed/);
  });
  it('keeps reopen in view: greyed while the month is open or without the permission', () => {
    expect(reopenBlocked(month())?.[1]).toMatch(/is open/);
    expect(reopenBlocked(month({status:'closed',can:{manage:false}}))?.[1]).toMatch(/permission/);
    expect(reopenBlocked(month({status:'closed'}))).toBeUndefined();
  });
  it('opens each named difference on its own record', () => {
    expect(reconcileIssueHref({kind:'lease',id:'l1'})).toBe('/property-management/rent?pm-rent-x-lease=l1');
    expect(reconcileIssueHref({kind:'receipt',id:'r1',lease_id:'l1'})).toBe('/property-management/rent?pm-rent-x-lease=l1&pm-rent-x-receipt=r1');
    expect(reconcileIssueHref({kind:'bill',id:'b1'})).toBe('/property-management/finance?pm-finance-view=bills&pm-finance-x-record=b1');
    expect(reconcileIssueHref({kind:'journal',id:'j1'})).toBe('/property-management/finance?pm-finance-view=journals&pm-finance-x-record=j1');
    expect(reconcileIssueHref({})).toBeNull();
  });
  it('books up to the month end, or today while it runs; the month to close defaults to last month', () => {
    expect(bookUntil(month())).toBe('2026-11-30');
    expect(bookUntil(month({to:'2026-12-31'}))).toBe('2026-12-06');
    expect(lastMonth('2026-12-06')).toBe('2026-11');
    expect(lastMonth('2027-01-15')).toBe('2026-12');
  });
});
