import { useState } from 'react';
import { useHas } from '@/lib/access/useAccess';
import { ActionsMenu, type ActionsMenuItem } from '@/components/ui/standard/ActionsMenu';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { tiktokAdsApi, snapchatAdsApi, xAdsApi, type AdAccount, type DraftCampaign, type LifecycleAction, type LifecycleApi } from '@/lib/adRoutes/client';
import { adRouteErrorText, type AdRoutePlatform } from '@/lib/adRoutes/errors';
import { ErrorNotice, useStudio } from '../StudioWorkspace';
import { busyReason, rowMenuName } from './CampaignListParts';

export function CampaignControls({ platform,row,account,available,disabled,onChanged,api,more=[] }: {
  platform:AdRoutePlatform; row:DraftCampaign; account?:AdAccount; available:boolean; disabled:boolean;
  onChanged:()=>void; api?:LifecycleApi;
  /** The table's own actions for this row, listed in the same menu. */
  more?:ActionsMenuItem[];
}) {
  const s=useStudio();
  const canActivate=useHas('marketing','campaigns.activate'), canPush=useHas('marketing','campaigns.push');
  const client=api ?? (platform==='tiktok' ? tiktokAdsApi : platform==='snapchat'?snapchatAdsApi:xAdsApi);
  const [action,setAction]=useState<LifecycleAction|null>(null), [busy,setBusy]=useState(false), [error,setError]=useState<unknown>(null);
  const label=(value:LifecycleAction) => value==='activate' ? s.text('تشغيل','Turn on') : value==='pause' ? s.text('إيقاف مؤقت','Pause') : value==='end' ? s.text('إنهاء الحملة','End campaign') : s.text('التحقق من الحالة','Recheck status');
  async function run(value:LifecycleAction) {
    if(!row.external_id) return;
    setBusy(true);setError(null);
    try { await client.lifecycle(value,row.external_id);setAction(null);onChanged(); }
    catch(cause) { setError(cause);throw new Error(adRouteErrorText(cause,s.ar,platform)); }
    finally {setBusy(false);}
  }
  const verified=account?.payer==='client'||account?.payer==='wassel';
  const wallet=account?.payer==='wassel';
  const billingReason=`${platform}-billing-required-${row.external_id}`;
  const ready=available && verified && account?.connected && account.currency==='SAR' && !account.test_account;
  const terminal=row.state==='ended'||row.state==='ending';
  // Checking is the next step while the platform has not confirmed the state, so it then stays beside the row.
  const recheck=()=>{void run('recheck').catch(()=>undefined);};
  const unconfirmed=row.state==='needs_checking'||row.state==='incomplete'||row.state==='ending';
  const wait=busyReason(disabled||busy,s.ar);
  const items:ActionsMenuItem[]=[
    ...(canPush&&row.external_id&&!terminal?[{key:'end',label:label('end'),onClick:()=>setAction('end'),disabledReason:wait}]:[]),
    ...(row.external_id&&!unconfirmed?[{key:'recheck',label:label('recheck'),onClick:recheck,disabledReason:wait}]:[]),
    ...more,
  ];
  return <>
    {canActivate && !terminal && row.state!=='active' && <button className="app-btn" disabled={disabled||busy||!ready||row.state!=='paused'} aria-describedby={!available?`${platform}-turn-on-reason`:!verified?billingReason:undefined} onClick={()=>setAction('activate')}>{label('activate')}</button>}
    {canActivate && !terminal && available && !verified && <span className="app-muted" id={billingReason}>{s.text('يحتاج مسؤول الفوترة إلى تأكيد جهة الدفع لهذا الحساب أولاً.','The billing operator must verify the payer for this account first.')}</span>}
    {canActivate && !terminal && !available && <span className="app-muted">{s.text(platform==='tiktok'?'ينتظر رد تيك توك':platform==='snapchat'?'ينتظر رد سناب شات':'ينتظر تفعيل X',platform==='tiktok'?'Waiting for TikTok':platform==='snapchat'?'Waiting for Snapchat':'Waiting for X')}</span>}
    {canPush && row.external_id && row.state==='active' && <button className="app-btn" disabled={disabled||busy} onClick={()=>setAction('pause')}>{label('pause')}</button>}
    {row.external_id && unconfirmed && <button className="app-btn" disabled={disabled||busy} onClick={recheck}>{label('recheck')}</button>}
    <ActionsMenu compact ariaLabel={rowMenuName(row.name,s.ar)} items={items}/>
    <ErrorNotice error={error ? adRouteErrorText(error,s.ar,platform) : null}/>
    {action && <ConfirmAction open onClose={()=>setAction(null)} title={label(action)} actionLabel={label(action)}
      consequence={action==='activate' ? wallet ? s.text(`سيبدأ الإعلان وفق موعده وميزانيته. إذا كانت وصل تدفع للمنصة، تُحجز الميزانية الكاملة في المحفظة. الحملة: ${row.name}`,`This ad can start spending under its schedule and budget. If Wassel pays the platform, the full budget is held in your wallet. Campaign: ${row.name}`) : s.text(`سيبدأ الإعلان وفق موعده وميزانيته، وتدفع الشركة للمنصة مباشرة. الحملة: ${row.name}`,`The ad can start spending under its schedule and budget. The platform charges your company directly. Campaign: ${row.name}`)
        : action==='end' ? wallet ? s.text('يتوقف الإعلان وتبدأ التسوية. يبقى الرصيد محجوزاً حتى وصول أرقام المنصة النهائية؛ لا يمكن تشغيل الحملة المنتهية مجدداً.','The ad stops and settlement starts. Funds remain held until final platform costs arrive. An ended campaign cannot be restarted.') : s.text('يتوقف الإعلان وتنتهي الحملة. قد تصل تكاليف نهائية من المنصة لاحقاً؛ لا يمكن تشغيل الحملة المنتهية مجدداً.','Stops delivery and ends the campaign. Final provider costs may arrive later. An ended campaign cannot be restarted.')
        : wallet ? s.text('يتوقف عرض الإعلان، وتبقى ميزانيته محجوزة للتسوية أو إعادة التشغيل.','Ad delivery pauses. Its budget stays held for settlement or resuming.') : s.text('يتوقف عرض الإعلان. قد تصل تكاليف للعرض السابق من المنصة لاحقاً.','Ad delivery pauses. The platform may report charges for earlier delivery later.')}
      onConfirm={()=>run(action)}/>}
  </>;
}
