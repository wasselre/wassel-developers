/**
 * Adding a person from inside another form (owner brief 6 Dec 2026): a pop-up on the same page, never a jump to People.
 * It saves through People's own save (app_pm_party_action 'save', pm.parties.manage) and hands back the new person, so the
 * form that opened it picks them at once.
 */
import {useContext,useState} from 'react';
import {PmApiContext,type Row} from '@/lib/propertyManagement/api';
import {Overlay} from '@/components/ui/standard/Overlay';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {StandardForm,TextField,useStandardForm} from '@/components/ui/standard/Field';
import {SearchPicker} from '@/components/ui/standard/SearchPicker';
import {useAct} from './parts';
import {usePmText} from './standardPm';
import {ID_TYPE,OWNER_KIND,hasArabic} from './contractRequestWords';
import './ContractRequestEditor.css';

/** A new person from a typed name alone (inside a picker that sits in a pop-up already: no second pop-up, P3.6). */
export async function quickPerson(api:{partyAction:(action:string,payload:Row)=>Promise<Row>},name:string){
 const typed=name.trim(),saved=await api.partyAction('save',{kind:'person',...(hasArabic(typed)?{name_ar:typed}:{name_en:typed})});
 return {value:String(saved.id),label:typed};
}

export function PmNewPerson({name='',onClose,onSaved}:{name?:string;onClose:()=>void;onSaved:(person:{id:string;label:string})=>void}){
 const {t,isAr}=usePmText(),api=useContext(PmApiContext),form=useStandardForm(),act=useAct();
 const [v,setV]=useState({name,kind:'person',phone:'',email:'',id_type:'',id_number:''});
 const save=async()=>{
  if(!form.check())return;
  const typed=v.name.trim();
  await act.act(()=>api.partyAction('save',{kind:v.kind,...(hasArabic(typed)?{name_ar:typed}:{name_en:typed}),phone:v.phone.trim(),email:v.email.trim(),
   ...(v.id_type&&v.id_number.trim()?{id_type:v.id_type,id_number:v.id_number.trim()}:{})}),saved=>{onSaved({id:String((saved as Row).id),label:typed});});
 };
 return <Overlay open title={t('شخص جديد','New person')} onClose={()=>{if(!act.busy)onClose();}} closeBlocked={act.busy}
  primary={{label:t('إضافة الشخص واختياره','Add the person and pick them'),busy:act.busy,onClick:save}}>
  <StandardForm form={form} className="cr-form__body" onSubmit={()=>{void save();}}>
   {act.error&&<RevealedFailureBanner message={act.error} attempt={act.attempt} onClose={act.clear} onRetry={save}/>}
   <p className="cr-lead">{t('يُضاف إلى الأشخاص ويُختار في النموذج؛ تبقى في الصفحة نفسها.','They are added to People and picked in the form; you stay on this page.')}</p>
   <div className="cr-grid">
    <div className="cr-cell" data-span="6"><TextField label={t('الاسم','Name')} hint={t('بالعربية أو الإنجليزية','In Arabic or English')} value={v.name} onChange={name=>setV(o=>({...o,name}))} dir="auto" maxLength={160} validate={value=>value.trim()?undefined:t('اكتب الاسم.','Write the name.')}/></div>
    <div className="cr-cell" data-span="6"><SearchPicker noRecent label={t('النوع','Kind')} value={v.kind} options={Object.keys(OWNER_KIND).map(value=>({value,label:OWNER_KIND[value]![isAr?0:1]}))} onChange={kind=>setV(o=>({...o,kind}))}/></div>
    <div className="cr-cell" data-span="6"><TextField label={t('الجوال','Mobile')} value={v.phone} onChange={phone=>setV(o=>({...o,phone}))} type="tel" inputMode="tel" dir="ltr" maxLength={30}/></div>
    <div className="cr-cell" data-span="6"><TextField label={t('البريد','Email')} value={v.email} onChange={email=>setV(o=>({...o,email}))} inputMode="email" dir="ltr" maxLength={200}/></div>
    <div className="cr-cell" data-span="6"><SearchPicker noRecent label={t('نوع الهوية','Identity type')} value={v.id_type} options={Object.keys(ID_TYPE).map(value=>({value,label:ID_TYPE[value]![isAr?0:1]}))} onChange={id_type=>setV(o=>({...o,id_type}))}/></div>
    <div className="cr-cell" data-span="6"><TextField label={t('رقم الهوية','Identity number')} value={v.id_number} onChange={id_number=>setV(o=>({...o,id_number}))} dir="ltr" maxLength={40} validate={value=>!value.trim()||value.trim().length>=4?undefined:t('أربعة أحرف على الأقل.','At least four characters.')}/></div>
   </div>
  </StandardForm>
 </Overlay>;
}
