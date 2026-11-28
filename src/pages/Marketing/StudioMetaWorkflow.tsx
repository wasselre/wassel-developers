import { useEffect, useId, useRef, useState } from 'react';
import { dateText, useStudio } from './StudioWorkspace';
import { approved } from '@/lib/marketingOS/app';
import { loadMetaWorkflow,prepareMetaWorkflow,runMetaWorkflowStep,metaWorkflowOptions,previewMetaApprovedFile } from '@/lib/metaConnection/client';
import type { WorkflowSettings,WorkflowView,WorkflowReceipt } from '@/lib/metaConnection/workflow';
import { DEFAULT_AD_SETTINGS,defaultDestinationUrl,enabledVariants,type PaidAdSettings } from '@/lib/metaConnection/adSettings';
import { paidAdsApi } from '@/lib/paidAds/client';
import DateTimePicker from '@/pages/Records/components/DateTimePicker';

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
function ApprovedExport({fileId,kind,ar,preview}:{fileId:string;kind:'image'|'video';ar:boolean;preview:WorkflowApi['preview']}) {
  const [url,setUrl]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  return <div><button className="app-btn" disabled={busy||!preview} onClick={async()=>{setBusy(true);setError('');try{setUrl(await preview!(fileId));}catch{setError(ar?'تعذر عرض الملف المعتمد. أعد الفحص.':'The approved file could not be displayed. Recheck access.');}finally{setBusy(false);}}}>{ar?'عرض الملف المعتمد':'Review approved export'}</button>
    {url&&(kind==='image'?<img src={url} alt={ar?'التصميم المعتمد':'Approved export'} style={{display:'block',maxWidth:250,maxHeight:350,objectFit:'contain',marginTop:8}}/>:<video src={url} controls preload="metadata" style={{display:'block',maxWidth:300,maxHeight:350,marginTop:8}}/>)}{error&&<p role="alert">{error}</p>}</div>;
}
/** `linked`: the campaign is already in Meta (CampaignLive); the panel then shows only while a step is unfinished. */
export function StudioMetaWorkflow({campaignId,linked=false}:{campaignId:string;linked?:boolean}) {
  const s=useStudio(),c=s.data.campaigns.find(x=>x.id===campaignId)!;
  const [ad,setAd]=useState<PaidAdSettings|null>(null),[failed,setFailed]=useState(false);
  useEffect(()=>{let live=true;void paidAdsApi.settings().then(v=>{if(live)setAd(v);}).catch(e=>{console.error('[meta-workflow] paid ad settings',e);if(live){if(linked)setAd(DEFAULT_AD_SETTINGS);else setFailed(true);}});return()=>{live=false;};},[linked]);
  // A plan must carry the company's settings, so nothing is prepared on a guess.
  if(failed)return <p role="alert" className="app-notice">{s.text('تعذرت قراءة إعدادات الإعلانات. حدّث الصفحة.','The paid ad settings could not be read. Refresh the page.')}</p>;
  if(!ad)return null;
  const destination=c.requirements.execution_settings?.destination??ad.default_destination;
  return <MetaWorkflowPanel campaignId={campaignId} objective={c.objective} lifetimeBudget={c.requirements.execution_settings?.lifetime_budget??ad.min_daily_budget} adSettings={ad}
    destination={destination} url={c.requirements.execution_settings?.destination_url||defaultDestinationUrl(ad,destination==='whatsapp'||destination==='instant_form'?destination:'website')}
    items={s.data.content.filter(x=>x.campaign_id===campaignId&&['paid','both'].includes(x.purpose)).map(x=>({id:x.id,title:x.title,approved:approved(x,s.data.tasks)}))}
    ar={s.ar} api={api} onChange={()=>void s.reload()} linked={linked}/>;
}
export function MetaWorkflowPanel(p:{campaignId:string;objective:string;lifetimeBudget:number;destination:string;url:string;
  items:{id:string;title:string;approved:boolean}[];ar:boolean;api:WorkflowApi;onChange?:()=>void;adSettings?:PaidAdSettings;linked?:boolean}) {
  const t=(ar:string,en:string)=>p.ar?ar:en;
  const ad=p.adSettings??DEFAULT_AD_SETTINGS,both=enabledVariants(ad).length===2;
  const [view,setView]=useState<WorkflowView|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(true),[review,setReview]=useState(false),[editing,setEditing]=useState(false);
  const [selected,setSelected]=useState<string[]>([]),[settings,setSettings]=useState<WorkflowSettings>({lifetimeBudget:p.lifetimeBudget,endsAt:futureEnd(),country:'SA',destination:p.destination==='instant_form'?'instant_form':p.destination==='whatsapp'?'whatsapp':'website',url:p.url,policyReviewed:false});
  const [forms,setForms]=useState<{id:string;name:string;status:string}[]>([]),[formsError,setFormsError]=useState('');
  const [cityName,setCityName]=useState(''),[cities,setCities]=useState<{key:string;name:string;country_code:string;type:string}[]>([]);
  const stop=useRef(false),mounted=useRef(true),shownLinked=useRef(false),headingId=useId(),[attempt,setAttempt]=useState(0);
  useEffect(()=>{mounted.current=true;setBusy(true);setView(null);setEditing(false);void p.api.load(p.campaignId).then(v=>{if(mounted.current)setView(v);}).catch(e=>{if(mounted.current)setError(e.message);}).finally(()=>{if(mounted.current)setBusy(false);});return()=>{mounted.current=false;stop.current=true;};},[p.campaignId,attempt]);
  async function task(fn:()=>Promise<void>) {setBusy(true);setError('');try{await fn();}catch(e){setError(e instanceof Error?e.message:String(e));}finally{if(mounted.current)setBusy(false);}}
  async function options(q?:string){await task(async()=>{const o=await p.api.options(p.campaignId,q);if(q)setCities(o.cities.filter(c=>c.country_code==='SA'&&c.type==='city'));else{setForms(o.forms.filter(f=>f.status==='ACTIVE'));setFormsError(o.formsError??'');}});}
  async function prepare(){await task(async()=>{setView(await p.api.prepare(p.campaignId,{...settings,endsAt:new Date(settings.endsAt).toISOString()},selected,cityName));setReview(false);setEditing(false);});}
  const frozen=!!view?.steps.some(x=>x.state!=='pending');
  function edit(){if(!view?.plan)return;setSettings({...view.plan.settings,endsAt:localDateTime(view.plan.settings.endsAt),policyReviewed:false});setCityName(view.plan.cityName??'');setSelected(view.plan.content.map(x=>x.id));setEditing(true);}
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
  const done=!!view?.steps.length&&view.steps.every(x=>x.state==='created');
  // On a campaign already linked in Meta the plan is read-only and the panel shows only while a step is unfinished
  // (pending, unconfirmed or rejected), so it can still be created, rechecked or retried. Once it has shown, it stays
  // to confirm the result. Without a plan there is nothing to finish here.
  const unfinished=!!view?.plan&&view.steps.some(x=>x.state!=='created');
  if(unfinished)shownLinked.current=true;
  if(p.linked&&(!view?.plan||!unfinished&&!shownLinked.current))return error?<div role="alert" className="app-notice"><span>{t('تعذّرت قراءة خطوات الإعلانات المتوقفة.','The paused ad steps could not be read.')} {error}</span><button className="app-btn" disabled={busy} onClick={()=>{setError('');setAttempt(n=>n+1);}}>{t('إعادة المحاولة','Try again')}</button></div>:null;
  // A pending step whose earlier steps are all created: what "Create all ads as paused" would actually send.
  const runnable=!!view?.steps.some(x=>x.state==='pending'&&x.depends.every(d=>view.steps.find(s=>s.key===d)?.state==='created'));
  return <section className="app-card" aria-labelledby={headingId} data-meta-workflow={p.linked?'linked':'setup'} style={{marginTop:20}}>
    <div className="app-section-head"><h3 id={headingId}>{t('المجموعات والإعلانات في Instagram','Instagram ad sets and ads')}</h3><span className="app-chip">{t('متوقفة · دون إنفاق','Paused · no spending')}</span></div>
    <p className="app-muted">{both?t('تصميم مستقل للفيد وآخر للستوري والريلز. تُستخدم الملفات والتعليقات المعتمدة فقط.','Separate feed and Stories/Reels exports. Only approved designs and captions are used.'):ad.instagram_feed?t('الفيد فقط. تُستخدم الملفات والتعليقات المعتمدة فقط.','Feed only. Only approved designs and captions are used.'):t('الستوري والريلز فقط. تُستخدم الملفات والتعليقات المعتمدة فقط.','Stories and Reels only. Only approved designs and captions are used.')}</p>
    {error&&<p role="alert" className="app-notice">{error}</p>}
    {p.linked&&unfinished&&<p className="app-notice">{t('بعض خطوات الإعلانات لم تكتمل. أعد المحاولة أو أعد الفحص هنا؛ الخطة للقراءة فقط.','Some ad steps are not finished. Retry or recheck them here; the plan is read-only.')}</p>}
    {!view?.plan||editing?<div>
      {editing&&<p className="app-notice">{frozen?t('أضف محتوى معتمداً دون تغيير الإعدادات أو الإعلانات السابقة.','Add approved content while preserving the existing settings and ads.'):t('يمكن تعديل الخطة قبل إرسال أول طلب.','The plan can be changed before the first request is sent.')}</p>}
      <div className="app-grid" style={{gridTemplateColumns:'repeat(auto-fit,minmax(210px,1fr))',marginTop:16}}>
        <label>{t(`الميزانية الكاملة (${ad.currency})`,`Lifetime budget (${ad.currency})`)}<input disabled={frozen} type="number" min={ad.min_daily_budget} step="0.01" value={settings.lifetimeBudget} onChange={e=>setSettings({...settings,lifetimeBudget:Number(e.target.value)})}/></label>
        <label>{t('تاريخ ووقت انتهاء المجموعات الإعلانية','Ad-set end date and time')}<fieldset disabled={frozen} className="m-0 min-w-0 border-0 p-0"><DateTimePicker mode="datetime" value={settings.endsAt} onChange={endsAt=>setSettings({...settings,endsAt})} placeholder={t('اختر تاريخ الانتهاء','Choose the end date')}/></fieldset><span className="app-muted">{t('تلزم نهاية مستقبلية لكل مجموعة عند استخدام ميزانية كاملة.','Every ad set needs a future end date with a lifetime budget.')}</span></label>
        <label>{t('وجهة الإعلان','Ad destination')}<select disabled={frozen} value={settings.destination} onChange={e=>{setSettings({...settings,destination:e.target.value as WorkflowSettings['destination']});setFormsError('');}}>
          <option value="website">{t('موقع إلكتروني','Website')}</option><option value="instant_form">{t('نموذج فوري','Instant form')}</option><option value="whatsapp">{t('واتساب','WhatsApp')}</option>
        </select></label>
        <label>{t(settings.destination==='whatsapp'?'رابط رقم واتساب المتصل':'رابط وجهة الإعلان',settings.destination==='whatsapp'?'Connected WhatsApp wa.me link':'Ad destination URL')}<input disabled={frozen} type="url" value={settings.url} onChange={e=>setSettings({...settings,url:e.target.value})} placeholder="https://"/></label>
        {ad.saved_audience_id?<p>{t('الجمهور المحفوظ','Saved Audience')}: <bdi>{ad.saved_audience_name||ad.saved_audience_id}</bdi></p>:<>
          <label>{t('الجمهور داخل السعودية','Saudi audience')}<select disabled={frozen} value={settings.city??''} onChange={e=>setSettings({...settings,city:e.target.value||undefined})}><option value="">{t('جميع مناطق السعودية','All Saudi Arabia')}</option>{settings.city&&!cities.some(c=>c.key===settings.city)&&<option value={settings.city}>{cityName||settings.city}</option>}{cities.map(c=><option key={c.key} value={c.key}>{c.name}</option>)}</select></label>
          <label>{t('البحث عن مدينة','Find a city')}<input disabled={frozen} value={cityName} onChange={e=>{setCityName(e.target.value);setSettings({...settings,city:undefined});setCities([]);}}/><button className="app-btn" disabled={frozen||busy||cityName.length<2} onClick={()=>void options(cityName)}>{t('بحث','Search')}</button></label>
        </>}
      </div>
      {settings.destination==='instant_form'&&<div style={{marginTop:12}}><button className="app-btn" disabled={busy||frozen} onClick={()=>void options()}>{t('جلب النماذج المنشورة','Load published forms')}</button><label>{t('نموذج العملاء المحتملين','Lead form')}<select disabled={frozen} value={settings.leadFormId??''} onChange={e=>setSettings({...settings,leadFormId:e.target.value})}><option value="">{t('اختر نموذجاً','Choose a form')}</option>{settings.leadFormId&&!forms.some(f=>f.id===settings.leadFormId)&&<option value={settings.leadFormId}>{t('النموذج المحفوظ','Saved form')} {settings.leadFormId}</option>}{forms.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>{formsError&&<p role="alert">{formsError}</p>}</div>}
      <h4 style={{marginTop:20}}>{t('المحتوى المعتمد للحملة','Approved campaign content')}</h4>
      {!p.items.length&&<p>{t('أضف محتوى مدفوعاً واعتمد تصاميمه وتعليقه أولاً.','Add paid content and approve its exports and caption first.')}</p>}
      {p.items.map(c=><label key={c.id} style={{display:'flex',gap:8,margin:'8px 0'}}><input type="checkbox" disabled={!c.approved||busy||frozen&&!!view?.plan?.content.some(x=>x.id===c.id)} checked={selected.includes(c.id)} onChange={e=>setSelected(e.target.checked?[...selected,c.id]:selected.filter(id=>id!==c.id))}/>{c.title} {!c.approved&&<span>{t('— يحتاج اعتماداً','— needs approval')}</span>}</label>)}
      <label style={{display:'flex',gap:8,marginTop:16}}><input type="checkbox" checked={settings.policyReviewed} onChange={e=>setSettings({...settings,policyReviewed:e.target.checked})}/>{t('راجعت صحة العرض وحقوق الصور والموسيقى والتعليقات وروابط الوجهة ومناطق الأمان، وأن الجمهور والمحتوى لا يتضمنان تمييزاً في إعلانات العقارات.','I reviewed offer accuracy, image/music rights, captions, destination links, safe areas and nondiscriminatory housing content/targeting.')}</label>
      <p className="app-muted">{t('يتحقق الفحص من الملفات الأصلية. تتولى Meta مراجعة الإعلان؛ اجتياز فحص المقاسات لا يعني موافقتها.','Preflight measures the original files. Meta reviews the ad; passing size checks does not establish approval.')}</p>
      <button className="app-btn primary" style={{marginTop:12}} disabled={busy||!selected.length||!settings.policyReviewed||!Number.isFinite(Date.parse(settings.endsAt))||Date.parse(settings.endsAt)<=Date.now()} onClick={()=>void prepare()}>{busy?t('جارٍ فحص الملفات…','Checking files…'):t('فحص الملفات وتجهيز الإعلانات','Check files and prepare ads')}</button>
      {editing&&<button className="app-btn" disabled={busy} onClick={()=>setEditing(false)}>{t('إلغاء','Cancel')}</button>}
    </div>:<div>
      <div className="app-notice" style={{marginTop:14}}><span>{t('الميزانية الكاملة المخططة','Planned lifetime budget')}: <bdi dir="ltr">{view.plan.settings.lifetimeBudget} {ad.currency}</bdi> · {t('تنتهي','Ends')}: <bdi dir="ltr">{new Date(view.plan.settings.endsAt).toLocaleString(p.ar?'ar-SA-u-nu-latn':'en-GB')}</bdi> · {(view.plan.settings.variants??['feed','vertical']).length===2?t('تُقسم بين الفيد والستوري والريلز. لا يبدأ الإنفاق.','Split across feed and Stories/Reels. Spending stays off.'):t('لا يبدأ الإنفاق.','Spending stays off.')}</span></div>
      {view.plan.content.map(c=><div key={c.id} style={{marginTop:14}}><strong>{c.title}</strong><p style={{whiteSpace:'pre-wrap'}}>{c.caption}</p>{(view.plan?.settings.variants??(['feed','vertical'] as const)).map(v=><div key={v} style={{marginTop:12}}><b>{v==='feed'?t('فيد','Feed'):t('ستوري وريلز','Stories/Reels')}</b>{c.media[v].map(m=><div key={m.fileId}><p>{m.width} × {m.height} · {(m.bytes/1048576).toFixed(1)} MB {m.duration?` · ${m.duration.toFixed(1)} s`:''}<br/>{m.warnings.join(' ')}</p><ApprovedExport fileId={m.fileId} kind={m.kind} ar={p.ar} preview={p.api.preview}/></div>)}</div>)}</div>)}
      {done?<p role="status" className="app-notice">{t('تم إنشاء جميع المجموعات والمواد والإعلانات والتحقق منها. الحملات والمجموعات والإعلانات متوقفة؛ الإنفاق غير مفعّل.','All ad sets, creatives and ads are created and verified. Campaigns, ad sets and ads remain paused; spending is disabled.')}</p>:(!p.linked||runnable)&&<button className={p.linked?'app-btn':'app-btn primary'} disabled={busy} onClick={()=>setReview(true)}>{t('إنشاء جميع الإعلانات متوقفة','Create all ads as paused')}</button>}
      {!p.linked&&<button className="app-btn" disabled={busy} onClick={edit}>{frozen?t('إضافة محتوى معتمد','Add approved content'):t('تعديل الخطة','Edit plan')}</button>}
      {busy&&<button className="app-btn" onClick={()=>{stop.current=true;}}>{t('إيقاف بعد الطلب الحالي','Stop after current request')}</button>}
      {review&&<div className="app-notice"><p>{t('سيُرفع المحتوى المعتمد ويُنشأ في حساب الإعلانات المربوط. تُحفظ الميزانيات المخططة، وتبقى الحملات والمجموعات والإعلانات PAUSED.','Approved media will be uploaded to the connected ad account. Planned budgets are saved; campaigns, ad sets and ads stay PAUSED.')}</p><button className={p.linked?'app-btn':'app-btn primary'} onClick={()=>void runAll()}>{t('تأكيد الإنشاء دون تشغيل','Confirm creation without activation')}</button><button className="app-btn" onClick={()=>setReview(false)}>{t('إلغاء','Cancel')}</button></div>}
      <ul style={{paddingInlineStart:0,listStyle:'none'}}>{view.steps.map(step=><li key={step.key} style={{marginTop:10,display:'flex',flexWrap:'wrap',alignItems:'center',gap:8}}><span>{names[step.kind]} · {step.variant==='feed'?t('فيد','Feed'):t('ستوري/ريلز','Stories/Reels')} · {states[step.state]}
        {step.providerId&&<bdi style={{marginInline:8}}>{step.providerId}</bdi>}{step.reason&&<span> · {reason(step.reason)}</span>}
        {step.checkedAt&&<span className="app-muted"> · {dateText(step.checkedAt,p.ar,true)}</span>}</span>
        {step.state!=='pending'&&<button className="app-btn" disabled={busy} onClick={()=>void one(step)}>{step.state==='rejected'?t('إعادة المحاولة','Retry'):t('فحص نفس الطلب','Recheck same request')}</button>}
      </li>)}</ul>
    </div>}
  </section>;
}
