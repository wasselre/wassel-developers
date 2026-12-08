/**
 * The rent rule (migration 20261208620000_pm_rent_ceiling.sql): what approval does with a lease whose yearly rent is above
 * the unit's last lease. Riyadh's rent rule (Council of Ministers, in force 25 Sep 2025 for five years) freezes rents inside
 * the city's urban boundary; the company chooses here whether Wassel warns (default) or refuses at approval, and where.
 * Its own permission, pm.settings.rent_ceiling; the card is absent without it.
 */
import {useContext,useState} from 'react';
import {useHas} from '@/lib/access/useAccess';
import {Button} from '@/components/ui/standard/Button';
import {ChoiceButtons} from '@/components/ui/standard/ChoiceButtons';
import {ScreenState} from '@/components/ui/standard/States';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import type {Row} from '@/lib/propertyManagement/api';
import {usePmText} from '../standardPm';
import {usePmLoad,useAct} from '../parts';
import {PlaceCard} from '../placesParts';
import {LeasePagesApiContext} from './leasePagesApi';
import './lease.css';

type Mode='off'|'warn'|'refuse';type Scope='riyadh'|'all';
const modeOf=(row:Row|null):Mode=>row?.mode==='off'||row?.mode==='refuse'?row.mode:'warn';
const scopeOf=(row:Row|null):Scope=>row?.scope==='all'?'all':'riyadh';

export function RentCeilingHelp(){
 const {t}=usePmText();
 return <>
  <p>{t('نظام الإيجار في الرياض (قرار مجلس الوزراء، نافذ من 25 سبتمبر 2025 لمدة خمس سنوات) يمنع رفع الإيجار داخل النطاق العمراني للرياض، في العقود القائمة والجديدة.','Riyadh’s rent rule (Council of Ministers decision, in force from 25 September 2025 for five years) forbids raising rent inside Riyadh’s urban boundary, in existing and new leases.')}</p>
  <p>{t('الوحدة الشاغرة التي سبق تأجيرها تُؤجَّر بإجمالي آخر عقد لها في «إيجار»، والوحدة التي لم تُؤجَّر من قبل بالاتفاق. المخالفة غرامتها حتى إيجار سنة، وللهيئة العامة للعقار مدّ القاعدة إلى مدن أخرى.','A vacant unit let before is let at the total of its last Ejar lease; a unit never let is by agreement. A breach can be fined up to a year’s rent, and the Real Estate General Authority may extend the rule to other cities.')}</p>
  <p>{t('يقارن وصل إيجار العقد بإيجار آخر عقد للوحدة عند الاعتماد. الوحدة التي لا تُعرف مدينتها تُعامل كأنها في الرياض.','Wassel compares a lease’s rent with the unit’s last lease rent at approval. A unit whose city is not written counts as in Riyadh.')}</p>
 </>;
}

export function RentCeilingSetting(){
 const can=useHas('property','pm.settings.rent_ceiling');
 return can?<RentCeilingCard/>:null;
}

function RentCeilingCard(){
 const {t}=usePmText(),pages=useContext(LeasePagesApiContext),read=usePmLoad(()=>pages.rentCeilingRule(),[]),save=useAct(),data=read.data;
 const [draft,setDraft]=useState<{mode:Mode;scope:Scope}|null>(null),[changed,setChanged]=useState(false);
 const mode=draft?.mode??modeOf(data),scope=draft?.scope??scopeOf(data),dirty=!!data&&(mode!==modeOf(data)||scope!==scopeOf(data)),allowed=!!data?.can_change;
 const [stale,setStale]=useState(false);
 const submit=()=>{if(!data||!dirty||save.busy)return;setStale(false);void save.act(()=>pages.saveRentCeiling({mode,scope,expected:{mode:modeOf(data),scope:scopeOf(data)}}).catch(reason=>{if(/\bstale\b/.test(String((reason as Error)?.message??reason)))setStale(true);throw reason;}),result=>{const row=result as Row;read.setData({...data,mode:row.mode,scope:row.scope});setDraft(null);setChanged(true);});};
 const reload=()=>{save.clear();setStale(false);setDraft(null);void read.reload();};
 const lead=mode==='off'?t('لا يقارن وصل الإيجار بآخر عقد.','Wassel does not compare rent with the last lease.'):mode==='refuse'?t('لا يُعتمد عقد إيجاره أعلى من آخر عقد للوحدة؛ يبقى بانتظار الاعتماد حتى يُعدّل الإيجار.','A lease whose rent is above the unit’s last lease is not approved; it waits for approval until the rent is changed.'):t('ينبّه نموذج العقد إلى الإيجار الأعلى من آخر عقد، ويُعتمد العقد ويُسجّل ذلك في سجله.','The lease form warns about a rent above the last lease; the lease is approved and this is recorded in its history.');
 return <PlaceCard title={t('قاعدة الإيجار','Rent rule')} help={<RentCeilingHelp/>}>
  <ScreenState status={!data?read.error?/permission|صلاحية/i.test(read.error)?'no-access':'failed':'loading':'ready'} loading={{variant:'record-body'}} noAccess={{message:t('تحتاج صلاحية قاعدة الإيجار.','Rent rule permission is required.')}} failed={{message:read.error,onRetry:read.retry}}>
   {data&&<div className="pm-settings__setting">
    <ChoiceButtons label={t('عند إيجار أعلى من آخر عقد','When rent is above the last lease')} value={mode} onChange={value=>{setChanged(false);setDraft({mode:value as Mode,scope});}} options={[{value:'warn',label:t('تنبيه','Warn'),disabled:!allowed||save.busy},{value:'refuse',label:t('منع الاعتماد','Refuse approval'),disabled:!allowed||save.busy},{value:'off',label:t('إيقاف','Off'),disabled:!allowed||save.busy}]}/>
    {mode!=='off'&&<ChoiceButtons label={t('أين تنطبق','Where it applies')} value={scope} onChange={value=>{setChanged(false);setDraft({mode,scope:value as Scope});}} options={[{value:'riyadh',label:t('وحدات الرياض','Riyadh units'),disabled:!allowed||save.busy},{value:'all',label:t('كل الوحدات','All units'),disabled:!allowed||save.busy}]}/>}
    <p className="pm-settings__hint" role="status">{lead}</p>
    {save.error&&<RevealedFailureBanner message={stale?t('تغيّرت القاعدة منذ فتحت الصفحة؛ اقرأها من جديد ثم اختر.','The rule changed since you opened the page; read it again, then choose.'):save.error} attempt={save.attempt} onClose={save.clear} onRetry={stale?reload:submit}/>}
    {allowed&&(dirty||save.busy)&&<div className="pm-settings__row"><Button busy={save.busy} onClick={submit}>{t('حفظ القاعدة','Save the rule')}</Button><Button tone="quiet" disabled={save.busy} onClick={()=>{save.clear();setDraft(null);}}>{t('تراجع','Undo')}</Button></div>}
    {changed&&!dirty&&!save.error&&<p className="pm-settings__hint" role="status">{t('حُفظت القاعدة.','The rule is saved.')}</p>}
   </div>}
  </ScreenState>
 </PlaceCard>;
}
