import { useCallback,useEffect,useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useHas } from '@/lib/access/useAccess';
import { serviceOn } from '@/lib/services';
import { xAdsApi,type XAdsApi,type XAdsView,type XCreativeChoices } from '@/lib/adRoutes/client';
import { adRouteErrorText } from '@/lib/adRoutes/errors';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { Overlay } from '@/components/ui/standard/Overlay';
import { TextField } from '@/components/ui/standard/Field';
import { latinDigits } from '@/components/ui/standard/format';
import { ErrorNotice,useStudio } from '../StudioWorkspace';
import { AccountLines,accountLabel,noCampaignsLine,NoCampaignsReason,PausedCampaignsTable,turnOnReason } from './PausedCampaigns';
import { PlatformBilling } from './PlatformBilling';
import FeeNotice from './FeeNotice';
import { ListNotice,PlatformHead } from './CampaignListParts';

export default function XCampaigns({api=xAdsApi}:{api?:XAdsApi}){
  const s=useStudio(),enabled=serviceOn('/api/x-ads');
  const canConnect=useHas('marketing','marketing.connections_manage'),canPush=useHas('marketing','campaigns.push');
  const [data,setData]=useState<XAdsView|null>(null),[error,setError]=useState<unknown>(null),[busy,setBusy]=useState(''),[modal,setModal]=useState<'add'|'create'|null>(null),[notice,setNotice]=useState('');
  const [params,setParams]=useSearchParams();
  const [callbackFailed,setCallbackFailed]=useState(false);
  useEffect(()=>{if(!params.has('x_ads')&&!params.has('x_ads_error'))return;
    if(params.get('x_ads')==='connected')setNotice(s.text('تم ربط إعلانات X. أضف حساب الإعلانات الآن.','X Ads connected. Add your ad account now.'));
    if(params.has('x_ads_error'))setCallbackFailed(true);
    const clean=new URLSearchParams(params);clean.delete('x_ads');clean.delete('x_ads_error');setParams(clean,{replace:true});
  },[params,setParams,s]);
  const load=useCallback(async()=>{if(!enabled)return;try{setData(await api.view());setError(null);}catch(cause){setError(cause);}},[api,enabled]);
  useEffect(()=>{void load();},[load]);
  if(!enabled)return null;
  const used=new Set(data?.campaigns.map(row=>row.campaign_id));
  const campaigns=s.data.campaigns.filter(row=>!used.has(row.id));
  const accounts=data?.accounts.filter(row=>row.connected&&row.currency==='SAR')??[];
  const fail=(cause:unknown)=>adRouteErrorText(cause,s.ar,'x');
  async function connect(){setBusy('connect');setError(null);setCallbackFailed(false);try{const result=await api.connectStart();window.location.assign(result.url);}catch(cause){setError(cause);setBusy('');}}
  async function sync(id:string){setBusy(`sync:${id}`);try{await api.sync(id);await load();}catch(cause){setError(cause);}finally{setBusy('');}}
  return <section className="pa-local cl-block" aria-labelledby="x-campaigns-title">
    <PlatformHead platform="x" titleId="x-campaigns-title" title={s.text('حملاتك على X','Your X campaigns')} line={data&&!data.campaigns.length?noCampaignsLine('x',s.ar):undefined}
      help={s.text('اختر منشوراً موجوداً وأنشئ حملة متوقفة. لا يبدأ الإنفاق حتى تشغيلها.','Choose an existing post and create a paused campaign. Spending starts only after activation.')}>
        {canConnect&&data?.auth_enabled&&<button className="app-btn" disabled={!!busy} onClick={()=>void connect()}>{s.text('ربط إعلانات X','Connect X Ads')}</button>}
        {canConnect&&data?.campaigns_enabled&&<button className="app-btn" disabled={!!busy} onClick={()=>setModal('add')}>{s.text('إضافة حساب إعلانات','Add ad account')}</button>}
        {canPush&&data?.campaigns_enabled&&accounts.length>0&&<button className="app-btn" disabled={!!busy||!campaigns.length} onClick={()=>setModal('create')}>{s.text('حملة X جديدة','New X campaign')}</button>}
    </PlatformHead>
    {notice&&<ListNotice plain role="status">{notice}</ListNotice>}
    <ErrorNotice error={callbackFailed?s.text('تعذر ربط إعلانات X. أعد محاولة الربط.','X Ads could not connect. Try connecting again.'):error?fail(error):null}/>
    {!data&&!error&&<p role="status">{s.text('جارٍ قراءة الحملات…','Loading campaigns…')}</p>}
    {Boolean(error)&&<button className="app-btn" onClick={()=>void load()}>{s.text('إعادة المحاولة','Retry')}</button>}
    {data&&<>
      {!data.turn_on.available&&<ListNotice id="x-turn-on-reason">{turnOnReason('x',s.ar)}</ListNotice>}
      <AccountLines platform="x" accounts={data.accounts}/>
      {canPush&&!s.data.campaigns.length&&<NoCampaignsReason/>}
      {canPush&&s.data.campaigns.length>0&&!campaigns.length&&<p className="app-muted">{s.text('لكل حملة وصل حملة X بالفعل. أنشئ حملة وصل جديدة لإضافة حملة X أخرى.','Each Wassel campaign already has an X campaign. Create a new Wassel campaign to add another X campaign.')}</p>}
      {!data.accounts.length&&<p className="app-muted">{s.text('اربط إعلانات X ثم أضف حساباً بالريال السعودي. ربط النشر منفصل عن ربط الإعلانات.','Connect X Ads, then add an account in Saudi riyals. Publishing and ads use separate connections.')}</p>}
      <PlatformBilling platform="x" accounts={data.accounts} api={api} onChanged={()=>void load()}/>
      {data.accounts.some(account=>account.payer==='wassel')&&<FeeNotice route="x" main={false}/>}
      <PausedCampaignsTable platform="x" campaigns={data.campaigns} accounts={data.accounts} busy={busy} canSync={data.campaigns_enabled} onSync={id=>void sync(id)} available={data.turn_on.available} api={api} onChanged={()=>void load()}/>
    </>}
    {modal==='add'&&<XAccountForm api={api} onClose={()=>setModal(null)} onAdded={async()=>{setModal(null);await load();}}/>}
    {modal==='create'&&data&&<XCampaignForm api={api} campaigns={campaigns} accounts={accounts} onClose={()=>setModal(null)} onCreated={async(state)=>{setModal(null);setNotice(state==='confirmed'?s.text('أُنشئت الحملة متوقفة؛ لا يوجد إنفاق.','Campaign created paused. No spending has started.'):s.text('لم يكتمل التأكيد. تحقق من الحالة؛ لن نرسل طلب إنشاء مكرراً.','Creation is not fully confirmed. Recheck status; no duplicate create will be sent.'));await load();}}/>}
  </section>;
}
function XAccountForm({api,onClose,onAdded}:{api:XAdsApi;onClose:()=>void;onAdded:()=>Promise<void>}){
  const s=useStudio();const [rows,setRows]=useState<Awaited<ReturnType<XAdsApi['available']>>['accounts']|null>(null),[selected,setSelected]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState<unknown>(null);
  const load=useCallback(async()=>{try{setRows((await api.available()).accounts);setError(null);}catch(cause){setError(cause);}},[api]);useEffect(()=>{void load();},[load]);
  async function add(){const row=rows?.[Number(selected)];if(!row||busy)return;setBusy(true);try{await api.add(row.login_id,row.id);await onAdded();}catch(cause){setError(cause);}finally{setBusy(false);}}
  return <Overlay open title={s.text('إضافة حساب إعلانات X','Add an X ad account')} onClose={onClose} closeBlocked={busy}
    primary={{label:s.text('إضافة الحساب','Add account'),onClick:()=>void add(),busy,disabledReason:selected===''?s.text('اختر حساب الإعلانات أولاً.','Choose an ad account first.'):undefined}}
    secondary={{label:s.text('إلغاء','Cancel'),onClick:onClose,initialFocus:true,disabledReason:busy?s.text('انتظر اكتمال الإضافة.','Wait for the account to be added.'):undefined}}>
    <ErrorNotice error={error?adRouteErrorText(error,s.ar,'x'):null}/>
    {!rows&&!error&&<p role="status">{s.text('جارٍ قراءة الحسابات…','Loading accounts…')}</p>}
    {Boolean(error)&&<button className="app-btn" onClick={()=>void load()}>{s.text('إعادة المحاولة','Retry')}</button>}
    {rows?.length===0&&<p>{s.text('لا توجد حسابات إعلانات مقبولة لدى X لهذا الربط. اربط حساب X الصحيح ثم أعد المحاولة.','X lists no accepted ad accounts for this connection. Connect the correct X account, then retry.')}</p>}
    {rows&&rows.length>0&&<SearchPicker label={s.text('حساب الإعلانات','Ad account')} value={selected} onChange={setSelected} options={rows.map((row,index)=>({value:String(index),label:row.name,description:row.login_name}))}/>}
  </Overlay>;
}
function XCampaignForm({api,campaigns,accounts,onClose,onCreated}:{api:XAdsApi;campaigns:ReturnType<typeof useStudio>['data']['campaigns'];accounts:XAdsView['accounts'];onClose:()=>void;onCreated:(state:string)=>Promise<void>}){
  const s=useStudio();const [campaign,setCampaign]=useState(''),[account,setAccount]=useState(accounts.length===1?accounts[0]!.id:''),[funding,setFunding]=useState(''),[post,setPost]=useState(''),[location,setLocation]=useState('');
  const [budget,setBudget]=useState(''),[daily,setDaily]=useState(''),[start,setStart]=useState(''),[end,setEnd]=useState(''),[choices,setChoices]=useState<XCreativeChoices|null>(null),[busy,setBusy]=useState(false),[loading,setLoading]=useState(false),[error,setError]=useState<unknown>(null);
  useEffect(()=>{let disposed=false;setChoices(null);setFunding('');setPost('');setLocation('');if(!account)return;
    setLoading(true);api.creative(account).then(result=>{if(disposed)return;setChoices(result);if(result.funding.length===1)setFunding(result.funding[0]!.id);if(result.locations.length===1)setLocation(result.locations[0]!.id);setError(null);}).catch(cause=>{if(!disposed)setError(cause);}).finally(()=>{if(!disposed)setLoading(false);});
    return()=>{disposed=true;};
  },[api,account]);
  async function create(){if(busy)return;setBusy(true);try{const result=await api.create({campaign_id:campaign,ad_account_id:account,funding_instrument_id:funding,tweet_id:post,location_id:location,lifetime_budget:Number(budget),daily_budget:Number(daily),start_date_time:`${start.replace('T',' ')}:00`,end_date_time:`${end.replace('T',' ')}:00`});await onCreated(result.state);}catch(cause){setError(cause);}finally{setBusy(false);}}
  const validMoney=(value:string)=>/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(value)&&Number(value)>0&&Number(value)<=9999999.99;
  const moneyInput=(value:string)=>latinDigits(value).replace(/\u066B/g,'.').replace(/[\u066C,]/g,'');
  const ready=!!campaign&&!!account&&!!funding&&!!post&&!!location&&validMoney(budget)&&validMoney(daily)&&Number(daily)<=Number(budget)&&!!start&&!!end&&!loading;
  return <Overlay open title={s.text('حملة X جديدة','New X campaign')} onClose={onClose} size="wide" closeBlocked={busy}
    primary={{label:s.text('إنشاء حملة متوقفة','Create paused campaign'),onClick:()=>void create(),busy,disabledReason:!ready?s.text('أكمل تفاصيل الحملة المطلوبة.','Complete the required campaign details.'):undefined}}
    secondary={{label:s.text('إلغاء','Cancel'),onClick:onClose,initialFocus:true,disabledReason:busy?s.text('انتظر اكتمال الإنشاء.','Wait for creation to finish.'):undefined}}>
    <ErrorNotice error={error?adRouteErrorText(error,s.ar,'x'):null}/>
    <div className="pa-form-grid">
      <SearchPicker label={s.text('حملة وصل','Wassel campaign')} value={campaign} onChange={setCampaign} options={campaigns.map(row=>({value:row.id,label:row.name}))}/>
      <SearchPicker label={s.text('حساب إعلانات X','X ad account')} value={account} onChange={setAccount} options={accounts.map(row=>({value:row.id,label:accountLabel(row,accounts)}))}/>
      <TextField label={s.text('الميزانية الكاملة (ر.س)','Lifetime budget (SAR)')} value={budget} inputMode="decimal" dir="ltr" required onChange={value=>setBudget(moneyInput(value))}/>
      <TextField label={s.text('الحد اليومي (ر.س)','Daily limit (SAR)')} value={daily} inputMode="decimal" dir="ltr" required onChange={value=>setDaily(moneyInput(value))}/>
      <DateTimePicker label={s.text('البداية (بتوقيت الرياض)','Start (Riyadh time)')} value={start} onChange={setStart} from="00:00" to="23:45" step={15}/>
      <DateTimePicker label={s.text('النهاية (بتوقيت الرياض)','End (Riyadh time)')} value={end} onChange={setEnd} from="00:00" to="23:45" step={15}/>
      {loading&&<p role="status">{s.text('جارٍ قراءة خيارات X…','Loading X choices…')}</p>}
      {choices&&<>
        <SearchPicker label={s.text('طريقة دفع المنصة','Platform funding instrument')} value={funding} onChange={setFunding} options={choices.funding.map(row=>({value:row.id,label:row.name,description:row.currency}))}/>
        <SearchPicker label={s.text('المنشور الذي يُروّج','Post to promote')} value={post} onChange={setPost} options={choices.posts.map(row=>({value:row.id,label:row.text.slice(0,180)}))}/>
        <SearchPicker label={s.text('البلد','Country')} value={location} onChange={setLocation} options={choices.locations.map(row=>({value:row.id,label:s.ar?'السعودية':row.name}))}/>
        {(!choices.funding.length||!choices.posts.length||!choices.locations.length)&&<p className="app-muted">{s.text('يحتاج الإنشاء طريقة دفع فعالة بالريال ومنشوراً مؤهلاً وبلداً متاحاً لدى X. حدّث حساب X ثم أعد فتح هذه النافذة.','Creation needs an active SAR funding instrument, an eligible post and a country available from X. Update the X account, then reopen this form.')}</p>}
      </>}
    </div>
  </Overlay>;
}
