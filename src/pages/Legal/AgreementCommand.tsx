/** per-command version policies, private canonical receipts and pure-read recovery. */
import {useContext,useRef,useState,type SetStateAction} from 'react';
import {LegalApiContext,type AgreementDetail} from '@/lib/legal/api';
import {refusalCode} from '@/lib/parties/errors';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {useAppStore} from '@/stores/appStore';
import {legalFailure,useLegalMemoryDraft} from './designScope';
import {useLegalText} from './legalStandard';
import {useLegalReceipt} from './receiptDesign';
import {useAct} from './parts';
interface Guarded<T,G>{fields:T;guard:G;needsReview:boolean;receipt:AgreementDetail|null}
interface Evidence<T,G>{before:AgreementDetail;after:AgreementDetail;fields:T;guard:G;actor:string}
interface Options<T,G>{
 agreement:AgreementDetail;purpose:string;initial:()=>T;capture:(current:AgreementDetail)=>G;
 allowed:(current:AgreementDetail)=>boolean;stale:(current:AgreementDetail,guard:G)=>boolean;
 write:(fields:T,guard:G,current:AgreementDetail)=>Promise<AgreementDetail>;
 confirms:(evidence:Evidence<T,G>)=>boolean;validate:()=>boolean;
 reviewAllowed?:(current:AgreementDetail)=>boolean;onReviewed?:(current:AgreementDetail)=>void;onRead?:(current:AgreementDetail)=>void;
 onDone:(current:AgreementDetail)=>void;onUnavailable?:()=>void;
}
export function useAgreementCommand<T,G>(options:Options<T,G>){
 const {t,isAr}=useLegalText(),api=useContext(LegalApiContext),a=options.agreement,key=a.id+':'+options.purpose,preflight=useAct(),once=useRef(false),completed=useRef(false);
 const [draft,setDraft,clear]=useLegalMemoryDraft<Guarded<T,G>>('agreement-command:'+key,()=>({fields:options.initial(),guard:options.capture(a),needsReview:false,receipt:null})),[latest,setLatest]=useState<AgreementDetail|null>(null),[readError,setReadError]=useState('');
 const mayRun:()=>boolean=()=>(options.allowed(a)||command.uncertain)&&!draft.receipt;
 const command=useLegalReceipt<AgreementDetail>('agreement-command:'+key,mayRun,value=>setDraft(old=>({...old,receipt:value})));
 const unavailable=(reason:unknown)=>/42501|forbidden|permission|denied|\b40[134]\b|\bnot_found\b/i.test(String(reason));
 const readCurrent=async()=>{try{const value=await api.agreement(a.id);if(value?.id!==a.id||!Array.isArray(value.versions)||!value.can||!Number.isInteger(value.version))throw new Error('Unconfirmed agreement read');return value;}catch(reason){if(command.isCurrent()&&unavailable(reason))options.onUnavailable?.();throw new UserFacingError(legalFailure(reason,isAr,true));}};
 const inspect=()=>preflight.act(readCurrent,value=>{setLatest(value as AgreementDetail);options.onRead?.(value as AgreementDetail);});
 const run=async()=>{
  if(once.current||draft.receipt||!command.isCurrent()||!mayRun()||!command.uncertain&&(draft.needsReview||!options.validate()))return false;
  once.current=true;setReadError('');setDraft(old=>({...old}));let refusedWrite:unknown=null;
  try{
   if(command.uncertain)return await command.run(()=>Promise.reject(new UserFacingError('')),()=>Promise.reject(new UserFacingError('')));
   let snapshot:AgreementDetail|null=null;if(!await preflight.act(readCurrent,value=>{snapshot=value as AgreementDetail;options.onRead?.(value as AgreementDetail);}))return false;
   const before=snapshot as AgreementDetail|null;if(!before||!command.isCurrent())return false;
   if(!options.allowed(before)){setLatest(before);setReadError(t('لم يعد هذا الإجراء متاحاً على الاتفاقية. إدخالك ما زال هنا.','This action is no longer available on the agreement. Your entries are still here.'));return false;}
   if(options.stale(before,draft.guard)){setLatest(before);setDraft(old=>({...old,needsReview:true}));setReadError(t('تغيّرت الاتفاقية. راجع التفاصيل الحالية قبل المتابعة؛ إدخالك ما زال هنا.','The agreement changed. Review the current details before continuing; your entries are still here.'));return false;}
   const fields=structuredClone(draft.fields),guard=structuredClone(draft.guard),actor=useAppStore.getState().currentUserId;if(!actor){setReadError(t('سجّل الدخول مجدداً للمتابعة.','Sign in again to continue.'));return false;}
   return await command.run(async()=>{try{const result=await options.write(fields,guard,before);if(result?.id!==a.id||!Array.isArray(result.versions)||!result.can||!Number.isInteger(result.version))throw new Error('Unconfirmed agreement receipt');return result;}catch(reason){if(unavailable(reason))refusedWrite=reason;if(command.isCurrent()&&['stale_version','pack_changed','origin_changed'].includes(refusalCode(reason)??'')){setDraft(old=>({...old,needsReview:true}));throw new UserFacingError(legalFailure(reason,isAr));}throw reason;}},async()=>{const after=await readCurrent();if(!options.confirms({before,after,fields,guard,actor}))throw new UserFacingError(t('لم تتأكد النتيجة في القراءة الحالية. لم نكرر الإجراء؛ إدخالك وملفاتك ما زالت هنا.','This read has not confirmed the result. The action has not been repeated; your entries and files are still here.'));return after;});
  }finally{once.current=false;if(refusedWrite&&command.isCurrent())options.onUnavailable?.();}
 };
 const reviewed=()=>{if(!latest||!draft.needsReview||once.current||!command.isCurrent()||!options.allowed(latest)||options.reviewAllowed?.(latest)===false)return;command.reviewed();setDraft(old=>({...old,guard:options.capture(latest),needsReview:false}));setReadError('');options.onReviewed?.(latest);};
 const set=(next:SetStateAction<T>)=>{if(once.current||command.busy||preflight.busy||command.uncertain||draft.needsReview||draft.receipt||!command.isCurrent())return;setDraft(old=>({...old,fields:typeof next==='function'?(next as (value:T)=>T)(old.fields):next}));};
 const complete=()=>{if(!draft.receipt||completed.current||!command.isCurrent())return;completed.current=true;const value=draft.receipt;clear();options.onDone(value);};
 return {command,run,inspect,latest,current:latest??a,reviewed,set,complete,fields:draft.fields,guard:draft.guard,receipt:draft.receipt,needsReview:draft.needsReview,busy:command.busy||preflight.busy,frozen:command.uncertain||draft.needsReview||!!draft.receipt||!!latest&&!options.allowed(latest),readError:readError||preflight.error,closeReadError:()=>{setReadError('');preflight.clear();},canClose:()=>!once.current};
}
