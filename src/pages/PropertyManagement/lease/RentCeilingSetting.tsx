/**
 * The rent rule (migration 20261208620000_pm_rent_ceiling.sql): what approval does with a lease whose yearly rent is above
 * the unit's last lease. Riyadh's rent rule (Council of Ministers, in force 25 Sep 2025 for five years) freezes rents inside
 * the city's urban boundary; the company chooses here whether Wassel warns (default) or refuses at approval, and where.
 * Its own permission, pm.settings.rent_ceiling; the card is absent without it.
 */
import {useContext,useRef,useState} from 'react';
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
  <p>{t('نظام الإيجار في الرياض صدر بقرار مجلس الوزراء وأعلنته الهيئة العامة للعقار في سبتمبر 2025، نافذاً من 25 سبتمبر 2025 لمدة خمس سنوات. يمنع رفع الإيجار داخل النطاق العمراني للرياض، في العقود القائمة والجديدة.','Riyadh’s rent rule was issued by Council of Ministers decision and announced by the Real Estate General Authority (REGA) in September 2025, in force from 25 September 2025 for five years. It forbids raising rent inside Riyadh’s urban boundary, in existing and new leases.')}</p>
  <p>{t('الوحدة الشاغرة التي سبق تأجيرها تُؤجَّر بإيجار آخر عقد لها في «إيجار»، والوحدة التي لم تُؤجَّر من قبل بالاتفاق. المخالفة غرامتها حتى إيجار سنة، وللهيئة مدّ القاعدة إلى مدن أخرى.','A vacant unit let before is let at the rent of its last Ejar lease; a unit never let is by agreement. A breach can be fined up to a year’s rent, and REGA may extend the rule to other cities.')}</p>
  <p>{t('يقارن وصل الإيجار السنوي للعقد بالإيجار السنوي لآخر عقد للوحدة عند الاعتماد، ولا يقارن رسوم الخدمات. العقود التي تبدأ قبل 25 سبتمبر 2025 لا تُفحص. الوحدة التي لم تُكتب مدينة مبناها يُنبَّه عنها ولا يُمنع اعتمادها، مع طلب كتابة المدينة.','At approval Wassel compares a lease’s yearly rent with the yearly rent of the unit’s last lease; service charges are not compared. Leases starting before 25 September 2025 are not checked. A unit whose building has no city written is warned about, never refused, with a request to write the city.')}</p>
 </>;
}

export function RentCeilingSetting(){
 const can=useHas('property','pm.settings.rent_ceiling');
 return can?<RentCeilingCard/>:null;
}

function RentCeilingCard(){
 const {t}=usePmText(),pages=useContext(LeasePagesApiContext),read=usePmLoad(()=>pages.rentCeilingRule(),[]),save=useAct(),data=read.data,modeBox=useRef<HTMLDivElement>(null);
 const [draft,setDraft]=useState<{mode:Mode;scope:Scope}|null>(null),[stale,setStale]=useState(false);
 const mode=draft?.mode??modeOf(data),scope=draft?.scope??scopeOf(data),dirty=!!data&&(mode!==modeOf(data)||scope!==scopeOf(data)),allowed=!!data?.can_change;
 // After a save or a discard the buttons stay; focus goes back to the chosen option (UI-RC-2).
 const refocus=()=>requestAnimationFrame(()=>modeBox.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus());
 const submit=()=>{if(!data||!dirty||save.busy||stale)return;void save.act(()=>pages.saveRentCeiling({mode,scope,expected:{mode:modeOf(data),scope:scopeOf(data)}}).catch(reason=>{if(/\bstale\b/.test(String((reason as Error)?.message??reason)))setStale(true);throw reason;}),result=>{const row=result as Row;read.setData({...data,mode:row.mode,scope:row.scope});setDraft(null);refocus();});};
 const reread=()=>{save.clear();setStale(false);setDraft(null);void read.reload().then(refocus);};
 const discard=()=>{save.clear();setDraft(null);refocus();};
 const choose=(next:{mode:Mode;scope:Scope})=>{if(!stale)setDraft(next);};
 const off=!allowed||save.busy||stale;
 const lead=mode==='off'?t('لا يقارن وصل الإيجار بآخر عقد.','Wassel does not compare rent with the last lease.'):mode==='refuse'?t('لا يُعتمد عقد إيجاره السنوي أعلى من آخر عقد للوحدة؛ يبقى بانتظار الاعتماد حتى يُعدّل الإيجار.','A lease whose yearly rent is above the unit’s last lease is not approved; it waits for approval until the rent is changed.'):t('ينبّه نموذج العقد ومن يعتمده إلى الإيجار الأعلى من آخر عقد، ويُعتمد العقد ويُسجّل ذلك في سجله.','The lease form and its approver are warned about a rent above the last lease; the lease is approved and this is recorded in its history.');
 const modeLabel=t('عند إيجار أعلى من آخر عقد','When rent is above the last lease'),scopeLabel=t('أين تنطبق','Where it applies');
 return <PlaceCard title={t('قاعدة الإيجار','Rent rule')} help={<RentCeilingHelp/>}>
  <ScreenState status={!data?read.error?/permission|صلاحية/i.test(read.error)?'no-access':'failed':'loading':'ready'} loading={{variant:'record-body'}} noAccess={{message:t('تحتاج صلاحية قاعدة الإيجار.','Rent rule permission is required.')}} failed={{message:read.error,onRetry:read.retry}}>
   {data&&<div className="pm-settings__setting pm-lease-rule">
    <div className="pm-lease-rule__group" ref={modeBox}><p className="pm-lease-rule__label" aria-hidden="true">{modeLabel}</p>
     <ChoiceButtons label={modeLabel} value={mode} onChange={value=>choose({mode:value as Mode,scope})} options={[{value:'warn',label:t('تنبيه','Warn'),disabled:off},{value:'refuse',label:t('منع الاعتماد','Refuse approval'),disabled:off},{value:'off',label:t('إيقاف','Off'),disabled:off}]}/></div>
    <div className="pm-lease-rule__group"><p className="pm-lease-rule__label" aria-hidden="true">{scopeLabel}</p>
     <ChoiceButtons label={scopeLabel} value={scope} onChange={value=>choose({mode,scope:value as Scope})} options={[{value:'riyadh',label:t('وحدات الرياض','Riyadh units'),disabled:off||mode==='off'},{value:'all',label:t('كل الوحدات','All units'),disabled:off||mode==='off'}]}/>
     {mode==='off'&&<p className="pm-settings__hint">{t('القاعدة متوقفة.','The rule is off.')}</p>}</div>
    <p className="pm-settings__hint" role="status">{lead}</p>
    {save.error&&<RevealedFailureBanner message={stale?t('تغيّرت القاعدة منذ فتحت الصفحة؛ اقرأها من جديد ثم اختر.','The rule changed since you opened the page; read it again, then choose.'):save.error} attempt={save.attempt} onClose={save.clear} onRetry={stale?undefined:submit}/>}
    {allowed&&<div className="pm-settings__row">
     {stale?<Button tone="secondary" busy={read.loading} onClick={reread}>{t('قراءة القاعدة من جديد','Read the rule again')}</Button>
      :<Button tone="secondary" busy={save.busy} result={save.saved?'saved':undefined} disabledReason={!dirty?t('لا يوجد تغيير للحفظ.','There is no change to save.'):undefined} onClick={submit}>{t('حفظ القاعدة','Save the rule')}</Button>}
     <Button tone="quiet" disabledReason={save.busy?t('انتظر اكتمال الحفظ.','Wait for the save to finish.'):!dirty?t('لا يوجد تغيير.','There is no change.'):undefined} onClick={discard}>{t('إلغاء التغيير','Discard change')}</Button>
    </div>}
   </div>}
  </ScreenState>
 </PlaceCard>;
}
