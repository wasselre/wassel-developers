import { useCallback, useEffect, useState } from 'react';
import { useHas } from '@/lib/access/useAccess';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { formatFull } from '@/components/ui/standard/dates';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import type { AdAccount,LifecycleApi,PlatformBillingView } from '@/lib/adRoutes/client';
import { adRouteErrorText,type AdRoutePlatform } from '@/lib/adRoutes/errors';
import { ErrorNotice,useStudio } from '../StudioWorkspace';
import { Field } from '../StudioForms';
import { accountLabel } from './PausedCampaigns';

export function PlatformBilling({platform,accounts,api,onChanged}:{platform:AdRoutePlatform;accounts:AdAccount[];api:LifecycleApi;onChanged:()=>void}) {
  const s=useStudio();const canManage=useHas('marketing','ads.billing_manage');
  const [data,setData]=useState<PlatformBillingView|null>(null),[error,setError]=useState<unknown>(null);
  const [account,setAccount]=useState(''),[payer,setPayer]=useState<'client'|'wassel'>('client'),[reference,setReference]=useState('');
  const [pending,setPending]=useState<{action:'verify'|'stop'|'removed';id:string}|null>(null);
  const load=useCallback(async()=>{if(!canManage)return;try{setData(await api.billing());setError(null);}catch(cause){setError(cause);}},[api,canManage]);
  useEffect(()=>{void load();},[load]);
  if(!canManage||(data&&!accounts.length&&!data.accounts.length))return null;
  const eligible=accounts.filter(row=>row.currency==='SAR'&&row.connected&&!row.test_account);
  async function act(){if(!pending)return;try{setData(await api.billingAction(pending.action,{account_id:pending.id,...(pending.action==='verify'?{payer,reference:reference.trim()}: {})}));setPending(null);setError(null);onChanged();}
    catch(cause){setError(cause);await load();throw new Error(adRouteErrorText(cause,s.ar,platform));}}
  const labels={verify:s.text('تسجيل التحقق من الدفع','Record billing verification'),stop:s.text('إيقاف الدفع والتشغيل','Stop billing and delivery'),removed:s.text('تأكيد إزالة جهة الدفع','Confirm billing removal')};
  return <section className="pa-local cl-part">
    <h3>{s.text('الدفع وحماية الإنفاق','Billing and spending protection')}</h3>
    <p className="app-muted">{s.text('يسجل مسؤول الفوترة ترتيب الدفع الذي أكّدته المنصة. ربط الحساب وحده لا يثبت من يدفع.','The billing operator records the payment arrangement confirmed by the platform. Connecting an account does not establish who pays.')}</p>
    <p className="app-muted">{s.text('الدفع من محفظة وصل لهذه المنصة ينتظر موافقة المنصة. يمكنك الآن التحقق من دفع الشركة مباشرة.','Wallet-funded billing for this platform awaits platform approval. You can verify company-paid billing now.')}</p>
    <ErrorNotice error={error?adRouteErrorText(error,s.ar,platform):null}/>
    {Boolean(error)&&!data&&<button className="app-btn" onClick={()=>void load()}>{s.text('إعادة المحاولة','Retry')}</button>}
    {eligible.length>0&&<form className="app-fields" onSubmit={event=>{event.preventDefault();if(account&&reference.trim().length>=8)setPending({action:'verify',id:account});}}>
      <SearchPicker label={s.text('حساب الإعلانات','Ad account')} value={account} onChange={setAccount} options={eligible.map(row=>({value:row.id,label:accountLabel(row,accounts)}))}/>
      <ChoiceButtons label={s.text('من يدفع للمنصة؟','Who pays the platform?')} value={payer} onChange={value=>setPayer(value as 'client'|'wassel')} options={[{value:'client',label:s.text('الشركة مباشرة','The company directly')},{value:'wassel',label:s.text('وصل، من ميزانية المحفظة','Wassel, from the wallet budget'),disabled:true}]}/>
      <Field label={s.text('مرجع تأكيد المنصة','Platform confirmation reference')}><input aria-label={s.text('مرجع تأكيد المنصة','Platform confirmation reference')} value={reference} onChange={event=>setReference(event.target.value)} minLength={8} maxLength={200} required/></Field>
      <button className="app-btn full" disabled={!account||reference.trim().length<8}>{labels.verify}</button>
    </form>}
    <ul className="app-list">{data?.accounts.map(row=>{
      const selected=accounts.find(item=>item.id===row.account_id);const health=data.protection.find(item=>item.account_id===row.account_id);
      const healthy=!!health?.last_success_at&&!health.last_error&&Date.parse(health.last_success_at)>Date.now()-5*60000;
      return <li key={row.account_id}><strong>{selected?accountLabel(selected,accounts):`${s.text('حساب غير متصل','Disconnected account')} · ${row.account_id}`}</strong>{' · '}
        {row.removal_confirmed_at?s.text('أُزيل الدفع','Billing removed'):row.stopped_at?s.text('طلب الإيقاف مسجّل؛ تابع إزالة الدفع لدى المنصة','Stop requested; follow up billing removal with the platform'):row.payer==='client'?s.text('تدفع الشركة مباشرة','Company pays directly'):s.text('تدفع وصل','Wassel pays')}
        {row.payer==='wassel'&&!row.removal_confirmed_at&&<p className="app-muted">{healthy?s.text('حماية الإنفاق تعمل','Spending protection is healthy'):s.text('حماية الإنفاق تحتاج متابعة؛ التشغيل الجديد ممنوع','Spending protection needs attention; new activation is blocked')}{health?.last_success_at&&` · ${formatFull(new Date(health.last_success_at),new Date(),s.ar?'ar':'en')}`}</p>}
        {!row.stopped_at&&<button className="app-btn" onClick={()=>setPending({action:'stop',id:row.account_id})}>{labels.stop}</button>}
        {row.stopped_at&&!row.removal_confirmed_at&&<button className="app-btn" onClick={()=>setPending({action:'removed',id:row.account_id})}>{labels.removed}</button>}
      </li>;
    })}</ul>
    {pending&&<ConfirmAction open onClose={()=>setPending(null)} title={labels[pending.action]} actionLabel={labels[pending.action]}
      consequence={pending.action==='verify'?s.text('تؤكد أن مرجع المنصة يثبت جهة الدفع المختارة لهذا الحساب. لا يفعّل هذا الإعلانات، وتظل صلاحية التشغيل والميزانية والحماية مطلوبة.','You confirm that the platform reference proves the selected payer for this account. This does not turn ads on. Activation permission, budget and protection are still required.')
        :pending.action==='stop'?s.text('يُمنع التشغيل الجديد وتُطلب إيقافات الحملات. يبقى التزام وصل حتى إزالة الدفع فعلياً لدى المنصة وتسوية الإنفاق.','New activation is blocked and campaign pauses are requested. Wassel remains liable until billing is actually removed at the platform and costs are settled.')
        :s.text('تؤكد إزالة جهة الدفع لدى المنصة. يجب إتمام تسوية الحجوز أولاً؛ يتوقف فحص هذا الحساب بعد التأكيد.','You confirm billing has been removed at the platform. Open holds must be settled first. Monitoring stops after this confirmation.')} onConfirm={act}/>}
  </section>;
}
