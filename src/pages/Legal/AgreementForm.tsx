/** Creation and amendments use the original actor/request-key idempotency contract. */
import {useContext} from 'react';
import {LegalApiContext,requestKey,type AgreementDetail} from '@/lib/legal/api';
import {AGREEMENT_KIND,word} from '@/lib/legal/labels';
import {ChoiceButtons} from '@/components/ui/standard/ChoiceButtons';
import {TextField,useStandardForm} from '@/components/ui/standard/Field';
import {legalMay} from './designScope';
import {LegalIntentFailure,useLegalIntent} from './intentDesign';
import {LegalTask} from './LegalTask';
import {useLegalText} from './legalStandard';
import {PartySelect} from './parts';
interface Fields{key:string;title:string;kind:string;party:string;counterparty:string}
export function AgreementForm({amends,canWrite,onDone,onClose}:{amends?:AgreementDetail;canWrite:()=>boolean;onDone:(a:AgreementDetail)=>void;onClose:()=>void}){
 const {t,isAr}=useLegalText(),api=useContext(LegalApiContext),form=useStandardForm(),allowed:()=>boolean=()=>legalMay('legal.review')&&(canWrite()||command.frozen||command.saved);
 const command=useLegalIntent<Fields,AgreementDetail>('new-agreement:'+(amends?.id??'standalone'),()=>({key:requestKey(amends?'legal-amendment':'legal-agreement'),title:amends?amends.title+' — '+t('تعديل','amendment'):'',kind:'service',party:'',counterparty:''}),allowed,async f=>{
  const value=await api.saveAgreement(null,null,amends?{title:f.title,amends_id:amends.id}:{title:f.title,kind:f.kind,party_id:f.party||null,counterparty:f.counterparty||null},f.key);
  if(!value?.id||!value.number||!Array.isArray(value.versions)||!Number.isInteger(value.version))throw new Error('Unconfirmed agreement receipt');return value;
 },onDone),f=command.fields;
 const submit=async()=>command.busy||!allowed()||!command.frozen&&!form.check()?false:command.run();
 return <LegalTask page title={amends?t('بدء تعديل على الاتفاقية','Start an agreement amendment'):t('اتفاقية جديدة','New agreement')} form={form} busy={command.busy} saved={command.saved} onSavedEnd={()=>{void command.complete();}} action={amends?t('بدء التعديل','Start the amendment'):t('فتح الاتفاقية','Open the agreement')} onClose={onClose} onSubmit={submit} disabledReason={!allowed()?t('تحتاج صلاحية المراجعة القانونية.','Legal review permission is required.'):undefined}>
 <LegalIntentFailure command={command} retry={submit}/>{command.receipt?<p>{command.receipt.number} · {command.receipt.title}</p>:<fieldset className="legal-form" disabled={command.busy||command.frozen}>{amends&&<p>{amends.number} · {amends.title}</p>}{amends&&<p className="legal-note">{t('تُنشأ اتفاقية جديدة مرتبطة بالأصل الموقّع؛ تبقى النسخة الأصلية وقراراتها محفوظة.','A new agreement is linked to the signed original. The original copy and decisions stay intact.')}</p>}
 <TextField label={t('العنوان','Title')} value={f.title} onChange={v=>command.set('title',v)} required maxLength={200} validate={v=>v.trim().length<3?t('اكتب عنواناً من 3 أحرف على الأقل.','Write a title of at least 3 characters.'):undefined}/>
 {!amends&&<><ChoiceButtons label={t('النوع','Kind')} value={f.kind} onChange={v=>command.set('kind',v)} options={Object.keys(AGREEMENT_KIND).map(value=>({value,label:word(AGREEMENT_KIND,value,isAr)}))}/><PartySelect label={t('الطرف الآخر من القائمة','The other side, from the list')} value={f.party} onChange={v=>command.set('party',v)}/><TextField label={t('أو اسمه إن لم يكن في القائمة','Or its name, when it is not on the list')} maxLength={200} value={f.counterparty} onChange={v=>command.set('counterparty',v)}/></>}
 </fieldset>}</LegalTask>;
}
