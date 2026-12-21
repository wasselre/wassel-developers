import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { formatDateTime } from '@/components/ui/standard/dates';
import { TextField, Tick } from '@/components/ui/standard/Field';
import { SelectField } from '@/components/ui/standard/SelectField';
import type { PreviewFormat, PreviewMedia } from '@/components/ui/standard/PostPreview';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { AdDevice, approvalOf, formatOf } from './StudioCampaignView';
import { formats } from './StudioMetaNumbers';
import { dateText, useStudio } from './StudioWorkspace';
import { approved } from '@/lib/marketingOS/app';
import { loadMetaWorkflow,prepareMetaWorkflow,runMetaWorkflowStep,metaWorkflowOptions,previewMetaApprovedFile } from '@/lib/metaConnection/client';
import type { Variant,WorkflowSettings,WorkflowView,WorkflowReceipt } from '@/lib/metaConnection/workflow';
import { DEFAULT_AD_SETTINGS,defaultDestinationUrl,enabledVariants,type PaidAdSettings } from '@/lib/metaConnection/adSettings';
import { paidAdsApi } from '@/lib/paidAds/client';
import './campaignPage.css';

const localDateTime = (value: string | Date) => {
  const date = value instanceof Date ? value : new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const futureEnd = () => localDateTime(new Date(Date.now() + 30 * 86_400_000));
export interface WorkflowApi {
  load:typeof loadMetaWorkflow;prepare:typeof prepareMetaWorkflow;run:typeof runMetaWorkflowStep;options:typeof metaWorkflowOptions;
  preview?:typeof previewMetaApprovedFile;
}
const api:WorkflowApi={load:loadMetaWorkflow,prepare:prepareMetaWorkflow,run:runMetaWorkflowStep,options:metaWorkflowOptions,preview:previewMetaApprovedFile};
/** The ad the page's device shows: its words from the plan, and its file once the person has asked for it. */
/** `planned`: its files are checked and can be opened here. */
export interface ShownAd {contentId:string;caption:string;planned?:boolean;format?:PreviewFormat;fileId?:string;media?:PreviewMedia}
/** Loads the planned file only when pressed. It shows in the page's device; on a phone, or with no such device, under the button too. */
function ApprovedExport({ad,kind,title,ar,account,preview,shown,onShow}:{ad:ShownAd&{fileId:string};kind:'image'|'video';title:string;ar:boolean;account?:string;preview:WorkflowApi['preview'];shown?:boolean;onShow?:(ad:ShownAd)=>void}) {
  const [media,setMedia]=useState<PreviewMedia|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const narrow=useNarrowScreen(),beside=!!onShow&&!narrow;
  async function load(){setBusy(true);setError('');try{const next:PreviewMedia={type:kind,url:await preview!(ad.fileId),alt:ar?`التصميم المعتمد: ${title}`:`Approved export: ${title}`};setMedia(next);onShow?.({...ad,media:next});}catch{setError(ar?'تعذر عرض الملف المعتمد. أعد الفحص.':'The approved file could not be displayed. Recheck access.');}finally{setBusy(false);}}
  return <><Button tone="secondary" disabled={busy||!preview} aria-pressed={beside?!!shown:undefined} onClick={()=>void load()}>{ar?'عرض الملف المعتمد':'Review approved export'}</Button>
    {media&&!beside&&<div className="campaign-export__device"><AdDevice ar={ar} account={account} media={media} caption={ad.caption} format={ad.format}/></div>}{error&&<p className="campaign-line campaign-line--danger" role="alert">{error}</p>}</>;
}
/** The file check's own warnings (src/lib/metaConnection/media.ts) in Arabic; one it does not know shows unchanged. */
const WARNINGS:Record<string,string>={
  'Review legibility and feed cropping.':'راجع وضوح النص وقصّ الصورة في الفيد.',
  'Review top/bottom safe areas, subtitles and interface overlays.':'راجع مناطق الأمان أعلى التصميم وأسفله، والترجمة النصية، وما تغطيه أزرار التطبيق.',
  'Confirm music/voice rights and review the exported audio.':'تأكد من حقوق الموسيقى والصوت، وراجع صوت الملف.',
};
/** The device beside the steps: what it shows, and who hears which ad it should show. Without it a file opens under its button. */
interface PagePreview {account?:string;shown?:ShownAd|null;onShow?:(ad:ShownAd)=>void;
  /** An earlier step of the page still has the main button (the campaign is not in Meta yet), so this card has none. */
  waiting?:boolean;
  /** The campaign is on at Meta, so this card may speak only of its own unfinished ads. */
  running?:boolean}
/** `linked`: the campaign is already in Meta (CampaignLive); the panel then shows only while a step is unfinished. */
export function StudioMetaWorkflow({campaignId,linked=false,...page}:{campaignId:string;linked?:boolean}&PagePreview) {
  const s=useStudio(),c=s.data.campaigns.find(x=>x.id===campaignId)!;
  const [ad,setAd]=useState<PaidAdSettings|null>(null),[failed,setFailed]=useState(false);
  useEffect(()=>{let live=true;void paidAdsApi.settings().then(v=>{if(live)setAd(v);}).catch(e=>{console.error('[meta-workflow] paid ad settings',e);if(live){if(linked)setAd(DEFAULT_AD_SETTINGS);else setFailed(true);}});return()=>{live=false;};},[linked]);
  // A plan must carry the company's settings, so nothing is prepared on a guess.
  if(failed)return <p role="alert" className="campaign-line campaign-line--danger">{s.text('تعذرت قراءة إعدادات الإعلانات. حدّث الصفحة.','The paid ad settings could not be read. Refresh the page.')}</p>;
  if(!ad)return null;
  const destination=c.requirements.execution_settings?.destination??ad.default_destination;
  return <MetaWorkflowPanel campaignId={campaignId} objective={c.objective} lifetimeBudget={c.requirements.execution_settings?.lifetime_budget??ad.min_daily_budget} adSettings={ad}
    destination={destination} url={c.requirements.execution_settings?.destination_url||defaultDestinationUrl(ad,destination==='whatsapp'||destination==='instant_form'?destination:'website')}
    items={s.data.content.filter(x=>x.campaign_id===campaignId&&['paid','both'].includes(x.purpose)).map(x=>({id:x.id,title:x.title,approved:approved(x,s.data.tasks),caption:approvalOf(x)?.caption}))}
    ar={s.ar} api={api} onChange={()=>void s.reload()} linked={linked} {...page}/>;
}
export function MetaWorkflowPanel(p:{campaignId:string;objective:string;lifetimeBudget:number;destination:string;url:string;
  items:{id:string;title:string;approved:boolean;caption?:string}[];ar:boolean;api:WorkflowApi;onChange?:()=>void;adSettings?:PaidAdSettings;linked?:boolean}&PagePreview) {
  const t=(ar:string,en:string)=>p.ar?ar:en;
  const ad=p.adSettings??DEFAULT_AD_SETTINGS,both=enabledVariants(ad).length===2;
  const [view,setView]=useState<WorkflowView|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(true),[review,setReview]=useState(false),[editing,setEditing]=useState(false);
  const [selected,setSelected]=useState<string[]>([]),[settings,setSettings]=useState<WorkflowSettings>({lifetimeBudget:p.lifetimeBudget,endsAt:futureEnd(),country:'SA',destination:p.destination==='instant_form'?'instant_form':p.destination==='whatsapp'?'whatsapp':'website',url:p.url,policyReviewed:false});
  // The box keeps what was typed ("12.0" on the way to 12.05); the plan gets its number, as the browser reads it.
  const [budget,setBudget]=useState(String(p.lifetimeBudget));
  const [forms,setForms]=useState<{id:string;name:string;status:string}[]>([]),[formsError,setFormsError]=useState('');
  const [cityName,setCityName]=useState(''),[cities,setCities]=useState<{key:string;name:string;country_code:string;type:string}[]>([]);
  const stop=useRef(false),mounted=useRef(true),shownLinked=useRef(false),headingId=useId(),[attempt,setAttempt]=useState(0);
  useEffect(()=>{mounted.current=true;setBusy(true);setView(null);setEditing(false);void p.api.load(p.campaignId).then(v=>{if(mounted.current)setView(v);}).catch(e=>{if(mounted.current)setError(e.message);}).finally(()=>{if(mounted.current)setBusy(false);});return()=>{mounted.current=false;stop.current=true;};},[p.campaignId,attempt]);
  async function task(fn:()=>Promise<void>) {setBusy(true);setError('');try{await fn();}catch(e){setError(e instanceof Error?e.message:String(e));}finally{if(mounted.current)setBusy(false);}}
  async function options(q?:string){await task(async()=>{const o=await p.api.options(p.campaignId,q);if(q)setCities(o.cities.filter(c=>c.country_code==='SA'&&c.type==='city'));else{setForms(o.forms.filter(f=>f.status==='ACTIVE'));setFormsError(o.formsError??'');}});}
  async function prepare(){await task(async()=>{setView(await p.api.prepare(p.campaignId,{...settings,endsAt:new Date(settings.endsAt).toISOString()},selected,cityName));setReview(false);setEditing(false);});}
  const frozen=!!view?.steps.some(x=>x.state!=='pending');
  function edit(){if(!view?.plan)return;setSettings({...view.plan.settings,endsAt:localDateTime(view.plan.settings.endsAt),policyReviewed:false});setBudget(String(view.plan.settings.lifetimeBudget));setCityName(view.plan.cityName??'');setSelected(view.plan.content.map(x=>x.id));setEditing(true);}
  // The device follows the plan's first ad, then whatever the person opens or ticks.
  const show=useRef(p.onShow);show.current=p.onShow;
  const first=view?.plan?.content[0],planned=first?.id;
  useEffect(()=>{if(first)show.current?.({contentId:first.id,caption:first.caption,planned:!editing});},[planned,editing]);
  async function runAll(){stop.current=false;setReview(false);await task(async()=>{
    let current=view;if(!current?.plan)return;
    for(let n=0;n<300&&!stop.current&&mounted.current;n++) {
      const step=current.steps.find(x=>x.state==='pending'&&x.depends.every(d=>current!.steps.find(s=>s.key===d)?.state==='created'));
      if(!step)break;current=await p.api.run(p.campaignId,step.key);setView(current);
      if(current.steps.find(x=>x.key===step.key)?.state!=='created')break;
    }
    p.onChange?.();
  });}
  async function one(step:WorkflowReceipt){await task(async()=>{setView(await p.api.run(p.campaignId,step.key,step.state==='rejected'));p.onChange?.();});}
  const names={adset:t('مجموعة إعلانية','Ad set'),media:t('رفع الملف','Media upload'),creative:t('المادة الإعلانية','Ad creative'),ad:t('الإعلان','Ad')};
  const states={pending:t('بانتظار الإنشاء','Pending'),attempted:t('تأكيد النتيجة','Confirm result'),uncertain:t('تحتاج فحصاً','Needs recheck'),rejected:t('رفضت Meta الطلب','Rejected by Meta'),created:t('تم التحقق','Verified')};
  // Workflow reasons are meta_error_<code>_<subcode>: compare the code exactly (code 100 must not read as code 10).
  const reason=(raw:string)=>{const [,code,subcode]=raw.match(/^meta_error_(\d+)(?:_(\d+))?$/)??[];return raw.startsWith('meta_rate_limit_')?t('حدّ Meta الطلبات مؤقتاً؛ انتظر قبل إعادة الفحص.','Meta temporarily rate-limited requests; wait before rechecking.')
    :subcode==='1359188'?t('أضف طريقة دفع لحساب الإعلانات في Meta، ثم أعد المحاولة.','Add a payment method to the ad account in Meta, then retry.')
    :subcode==='1885183'?t('تطبيق Meta في وضع التطوير؛ تُنشأ المادة الإعلانية بعد نشر التطبيق.','The Meta app is in development mode; the creative can be created once the app is live.')
    :code==='200'||code==='10'?t('راجع صلاحيات الصفحة والحساب.','Review Page and ad-account permissions.')
    :code==='190'?t('أعد فحص اتصال Meta.','Recheck the Meta connection.')
    :code==='100'?t('رفضت Meta الإعدادات أو المادة الإعلانية؛ راجعها قبل إعادة المحاولة.','Meta rejected the settings or creative; review them before retrying.')
    :t('أعد فحص نفس الطلب؛ قد يستغرق تجهيز الفيديو أو تأكيد الإنشاء بعض الوقت.','Recheck the same request; video processing or creation confirmation may take time.');};
  const tones:Record<WorkflowReceipt['state'],StatusTone>={pending:'quiet',attempted:'sand',uncertain:'sand',rejected:'danger',created:'success'};
  const done=!!view?.steps.length&&view.steps.every(x=>x.state==='created');
  // On a campaign already linked in Meta the plan is read-only and the panel shows only while a step is unfinished
  // (pending, unconfirmed or rejected), so it can still be created, rechecked or retried. Once it has shown, it stays
  // to confirm the result. Without a plan there is nothing to finish here.
  const unfinished=!!view?.plan&&view.steps.some(x=>x.state!=='created');
  if(unfinished)shownLinked.current=true;
  if(p.linked&&(!view?.plan||!unfinished&&!shownLinked.current))return error?<div role="alert" className="campaign-line campaign-line--danger campaign-line--action"><span>{t('تعذّرت قراءة خطوات الإعلانات المتوقفة.','The paused ad steps could not be read.')} {error}</span><Button tone="secondary" disabled={busy} onClick={()=>{setError('');setAttempt(n=>n+1);}}>{t('إعادة المحاولة','Try again')}</Button></div>:null;
  // A pending step whose earlier steps are all created: what "Create all ads as paused" would actually send.
  const runnable=!!view?.steps.some(x=>x.state==='pending'&&x.depends.every(d=>view.steps.find(s=>s.key===d)?.state==='created'));
  const pickEnd=Date.parse(settings.endsAt),ended=!Number.isFinite(pickEnd)||pickEnd<=Date.now();
  const blocked=busy?undefined:!selected.length?t('اختر محتوى معتمداً أولاً.','Choose approved content first.'):ended?t('اختر تاريخ انتهاء في المستقبل.','Choose an end date in the future.'):!settings.policyReviewed?t('ضع علامة المراجعة أعلاه أولاً.','Tick the review above first.'):undefined;
  // Written as the date box writes it, in the same (the person's) time zone.
  const end=view?.plan&&Number.isFinite(Date.parse(view.plan.settings.endsAt))?localDateTime(view.plan.settings.endsAt):'',planEnd=end?formatDateTime(end.slice(0,10),end.slice(11,16),new Date(),p.ar?'ar':'en').replace(/ (\S+)$/,'\u00A0$1'):'—';
  // The time and its "م"/"PM" never part at a line end (the campaign page at 820, Arabic): a no-break space joins them.
  // Every ad set and ad of a plan is sent to Meta as PAUSED and read back as PAUSED before it counts as verified (workflowPolicy.ts,
  // workflowRunner.ts). On a campaign that is on, only the unfinished ones are sure to be: someone may have turned the others on.
  const apart=!!p.running&&unfinished;
  const main=p.waiting?'secondary' as const:'main' as const;
  const variantName=(v:Variant)=>v==='feed'?t('فيد','Feed'):t('ستوري وريلز','Stories/Reels');
  return <section className="campaign-card" aria-labelledby={headingId} data-meta-workflow={p.linked?'linked':'setup'}>
    <div className="campaign-card__head"><h3 id={headingId}>{t('المجموعات والإعلانات في Instagram','Instagram ad sets and ads')}</h3>{!(p.running&&done)&&<StatusChip tone="sand">{apart?t('الإعلانات غير المكتملة متوقفة','Unfinished ads are paused'):t('متوقفة · دون إنفاق','Paused · no spending')}</StatusChip>}</div>
    <p className="campaign-card__text">{both?t('تصميم مستقل للفيد وآخر للستوري والريلز. تُستخدم الملفات والتعليقات المعتمدة فقط.','Separate feed and Stories/Reels exports. Only approved designs and captions are used.'):ad.instagram_feed?t('الفيد فقط. تُستخدم الملفات والتعليقات المعتمدة فقط.','Feed only. Only approved designs and captions are used.'):t('الستوري والريلز فقط. تُستخدم الملفات والتعليقات المعتمدة فقط.','Stories and Reels only. Only approved designs and captions are used.')}</p>
    {error&&<p role="alert" className="campaign-line campaign-line--danger">{error}</p>}
    {/* A campaign turned on at Meta no longer refuses Retry and Recheck (campaigns.ts): nobody has to pause it first. */}
    {p.linked&&unfinished&&<p className="campaign-line">{t('بعض خطوات الإعلانات لم تكتمل. أعد المحاولة أو أعد الفحص هنا؛ الخطة للقراءة فقط.','Some ad steps are not finished. Retry or recheck them here; the plan is read-only.')}</p>}
    {!view?.plan||editing?<div className="campaign-form">
      {editing&&<p className="campaign-line">{frozen?t('أضف محتوى معتمداً دون تغيير الإعدادات أو الإعلانات السابقة.','Add approved content while preserving the existing settings and ads.'):t('يمكن تعديل الخطة قبل إرسال أول طلب.','The plan can be changed before the first request is sent.')}</p>}
      <div className="campaign-fields">
        {/* A number box keeps the exact value typed and sent: cents, the minimum, and an empty box as 0 (docs: WorkflowSettings). */}
        <TextField label={t(`الميزانية الكاملة (${ad.currency})`,`Lifetime budget (${ad.currency})`)} type="number" inputMode="decimal" dir="ltr" disabled={frozen} min={ad.min_daily_budget} step="0.01" value={budget} onChange={value=>{setBudget(value);setSettings({...settings,lifetimeBudget:Number(value)});}}/>
        <div className="campaign-field"><DateTimePicker label={t('تاريخ ووقت انتهاء المجموعات الإعلانية','Ad-set end date and time')} disabled={frozen} allowPast from="00:00" to="23:59" step={1} defaultTime={settings.endsAt.slice(11,16)||undefined} value={settings.endsAt} onChange={endsAt=>setSettings({...settings,endsAt})} placeholder={t('اختر تاريخ الانتهاء','Choose the end date')} confirmLabel={t('تأكيد التاريخ والوقت','Confirm date and time')}/>
          <p className="campaign-field__hint">{t('تلزم نهاية مستقبلية لكل مجموعة عند استخدام ميزانية كاملة.','Every ad set needs a future end date with a lifetime budget.')}</p></div>
        <SelectField label={t('وجهة الإعلان','Ad destination')} disabled={frozen} value={settings.destination} onChange={destination=>{setSettings({...settings,destination:destination as WorkflowSettings['destination']});setFormsError('');}}
          options={[{value:'website',label:t('موقع إلكتروني','Website')},{value:'instant_form',label:t('نموذج فوري','Instant form')},{value:'whatsapp',label:t('واتساب','WhatsApp')}]}/>
        <TextField label={t(settings.destination==='whatsapp'?'رابط رقم واتساب المتصل':'رابط وجهة الإعلان',settings.destination==='whatsapp'?'Connected WhatsApp wa.me link':'Ad destination URL')} type="url" dir="ltr" disabled={frozen} value={settings.url} onChange={url=>setSettings({...settings,url})} placeholder="https://"/>
        {ad.saved_audience_id?<p className="campaign-field campaign-field__fact"><span>{t('الجمهور المحفوظ','Saved Audience')}</span> <bdi>{ad.saved_audience_name||ad.saved_audience_id}</bdi></p>:<>
          <SelectField label={t('الجمهور داخل السعودية','Saudi audience')} disabled={frozen} value={settings.city??''} onChange={city=>setSettings({...settings,city:city||undefined})}
            options={[{value:'',label:t('جميع مناطق السعودية','All Saudi Arabia')},...(settings.city&&!cities.some(c=>c.key===settings.city)?[{value:settings.city,label:cityName||settings.city}]:[]),...cities.map(c=>({value:c.key,label:c.name}))]}/>
          <div className="campaign-field campaign-field--search"><TextField label={t('البحث عن مدينة','Find a city')} disabled={frozen} value={cityName} onChange={name=>{setCityName(name);setSettings({...settings,city:undefined});setCities([]);}}/><Button tone="secondary" disabled={frozen||busy||cityName.length<2} onClick={()=>void options(cityName)}>{t('بحث','Search')}</Button></div>
        </>}
        {settings.destination==='instant_form'&&<div className="campaign-field campaign-field--wide">
          <SelectField label={t('نموذج العملاء المحتملين','Lead form')} disabled={frozen} value={settings.leadFormId??''} onChange={leadFormId=>setSettings({...settings,leadFormId})}
            options={[{value:'',label:t('اختر نموذجاً','Choose a form')},...(settings.leadFormId&&!forms.some(f=>f.id===settings.leadFormId)?[{value:settings.leadFormId,label:`${t('النموذج المحفوظ','Saved form')} ${settings.leadFormId}`}]:[]),...forms.map(f=>({value:f.id,label:f.name}))]}/>
          <Button tone="secondary" disabled={busy||frozen} onClick={()=>void options()}>{t('جلب النماذج المنشورة','Load published forms')}</Button>{formsError&&<p className="campaign-line campaign-line--danger" role="alert">{formsError}</p>}</div>}
      </div>
      <div className="campaign-choose"><h4>{t('المحتوى المعتمد للحملة','Approved campaign content')}</h4>
        {!p.items.length&&<p className="campaign-card__text">{t('أضف محتوى مدفوعاً واعتمد تصاميمه وتعليقه أولاً.','Add paid content and approve its exports and caption first.')}</p>}
        <div className="campaign-ticks">{p.items.map(c=><Tick key={c.id} className="marketing-standard-tick" label={<>{c.title} {!c.approved&&<span>{t('— يحتاج اعتماداً','— needs approval')}</span>}</>} disabled={!c.approved||busy||frozen&&!!view?.plan?.content.some(x=>x.id===c.id)} checked={selected.includes(c.id)}
          onChange={on=>{setSelected(on?[...selected,c.id]:selected.filter(id=>id!==c.id));if(on)p.onShow?.({contentId:c.id,caption:c.caption??''});}}/>)}</div></div>
      <div className="campaign-consent"><Tick className="marketing-standard-tick" checked={settings.policyReviewed} onChange={policyReviewed=>setSettings({...settings,policyReviewed})} label={t('راجعت صحة العرض وحقوق الصور والموسيقى والتعليقات وروابط الوجهة ومناطق الأمان، وأن الجمهور والمحتوى لا يتضمنان تمييزاً في إعلانات العقارات.','I reviewed offer accuracy, image/music rights, captions, destination links, safe areas and nondiscriminatory housing content/targeting.')}/></div>
      <p className="campaign-card__text">{t('يتحقق الفحص من الملفات الأصلية. تتولى Meta مراجعة الإعلان؛ اجتياز فحص المقاسات لا يعني موافقتها.','Preflight measures the original files. Meta reviews the ad; passing size checks does not establish approval.')}</p>
      <div className="campaign-actions">
        <Button tone={main} disabled={busy||!selected.length||!settings.policyReviewed||ended} disabledReason={blocked} onClick={()=>void prepare()}>{busy?t('جارٍ فحص الملفات…','Checking files…'):t('فحص الملفات وتجهيز الإعلانات','Check files and prepare ads')}</Button>
        {editing&&<Button tone="secondary" disabled={busy} onClick={()=>setEditing(false)}>{t('إلغاء','Cancel')}</Button>}
      </div>
    </div>:<div className="campaign-form">
      <p className="campaign-line">{t('الميزانية الكاملة المخططة','Planned lifetime budget')}: <bdi dir="ltr">{formats(p.ar,ad.currency).money(view.plan.settings.lifetimeBudget)}</bdi> · {t('تنتهي','Ends')}: <bdi>{planEnd}</bdi> · {(view.plan.settings.variants??['feed','vertical']).length===2?t('تُقسم بين الفيد والستوري والريلز. ','Split across feed and Stories/Reels. '):''}{apart?t('تبقى الإعلانات غير المكتملة متوقفة دون إنفاق حتى يشغّلها أحد.','Unfinished ads stay paused and spend nothing until someone turns them on.'):p.running?'':t('لا يبدأ الإنفاق.','Spending stays off.')}</p>
      {view.plan.content.map(c=><div key={c.id} className="campaign-planned"><h4 dir="auto">{c.title}</h4><p className="campaign-planned__caption" dir="auto">{c.caption}</p>
        <ul className="campaign-rows">{(view.plan?.settings.variants??(['feed','vertical'] as const)).flatMap(v=>c.media[v].map(m=><li key={`${v}:${m.fileId}`} className="campaign-export">
          <div className="campaign-rows__words"><b>{variantName(v)}</b><span><bdi dir="ltr">{m.width} × {m.height} · {(m.bytes/1048576).toFixed(1)} MB{m.duration?` · ${m.duration.toFixed(1)} s`:''}</bdi></span>{m.warnings.length>0&&<span dir="auto">{m.warnings.map(x=>p.ar?WARNINGS[x]??x:x).join(' ')}</span>}</div>
          <ApprovedExport ad={{contentId:c.id,caption:c.caption,planned:true,format:formatOf(m.width,m.height),fileId:m.fileId}} kind={m.kind} title={c.title} ar={p.ar} account={p.account} preview={p.api.preview} shown={p.shown?.fileId===m.fileId} onShow={p.onShow}/></li>))}</ul></div>)}
      {done&&<p role="status" className="campaign-line campaign-line--success">{p.running?t('تم إنشاء جميع المجموعات والمواد والإعلانات والتحقق منها.','All ad sets, creatives and ads are created and verified.'):t('تم إنشاء جميع المجموعات والمواد والإعلانات والتحقق منها. الحملات والمجموعات والإعلانات متوقفة؛ الإنفاق غير مفعّل.','All ad sets, creatives and ads are created and verified. Campaigns, ad sets and ads remain paused; spending is disabled.')}</p>}
      {(!p.linked||runnable||busy)&&<div className="campaign-actions">
        {!done&&(!p.linked||runnable)&&<Button tone={review?'secondary':main} disabled={busy} onClick={()=>setReview(true)}>{t('إنشاء جميع الإعلانات متوقفة','Create all ads as paused')}</Button>}
        {!p.linked&&<Button tone="secondary" disabled={busy} onClick={edit}>{frozen?t('إضافة محتوى معتمد','Add approved content'):t('تعديل الخطة','Edit plan')}</Button>}
        {busy&&<Button tone="secondary" onClick={()=>{stop.current=true;}}>{t('إيقاف بعد الطلب الحالي','Stop after current request')}</Button>}
      </div>}
      {review&&<div className="campaign-confirm"><p>{t('سيُرفع المحتوى المعتمد ويُنشأ في حساب الإعلانات المربوط. تُحفظ الميزانيات المخططة، وتبقى الحملات والمجموعات والإعلانات PAUSED.','Approved media will be uploaded to the connected ad account. Planned budgets are saved; campaigns, ad sets and ads stay PAUSED.')}</p>
        <div className="campaign-actions"><Button tone={main} onClick={()=>void runAll()}>{t('تأكيد الإنشاء دون تشغيل','Confirm creation without activation')}</Button><Button tone="secondary" onClick={()=>setReview(false)}>{t('إلغاء','Cancel')}</Button></div></div>}
      <ul className="campaign-rows">{view.steps.map(step=><li key={step.key} data-step={step.state}>
        <div className="campaign-rows__words"><b>{names[step.kind]}</b><span>{step.variant==='feed'?t('فيد','Feed'):t('ستوري/ريلز','Stories/Reels')}</span>{(step.providerId||step.checkedAt)&&<span className="campaign-rows__receipt">{step.providerId&&<bdi dir="ltr">{step.providerId}</bdi>}{step.checkedAt&&<span>{dateText(step.checkedAt,p.ar,true)}</span>}</span>}</div>
        <StatusChip tone={tones[step.state]}>{states[step.state]}</StatusChip>
        {step.state!=='pending'&&<Button tone="secondary" disabled={busy} onClick={()=>void one(step)}>{step.state==='rejected'?t('إعادة المحاولة','Retry'):t('فحص نفس الطلب','Recheck same request')}</Button>}
        {step.reason&&<p className="campaign-rows__reason">{reason(step.reason)}</p>}
      </li>)}</ul>
    </div>}
  </section>;
}
