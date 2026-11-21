/** HR's original case-scoped reader owns access; Legal keeps no copy of employment terms. */
import {useState} from 'react';
import {Button} from '@/components/ui/standard/Button';
import {StatusChip} from '@/components/ui/standard/Chips';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {LoadingShapes} from '@/components/ui/standard/States';
import {useLegalAuthorityKey} from './designScope';
import {dayText,useLegalText} from './legalStandard';
import {FileLink,Section,useLegalLoad} from './parts';
export default function HrTermsPanel({handoffId,revision=''}:{handoffId:string;revision?:string}){const scope=useLegalAuthorityKey();return <TermsForCase key={[scope,handoffId,revision].join(':')} handoffId={handoffId}/>;}
function TermsForCase({handoffId}:{handoffId:string}){
 const {t,isAr,language}=useLegalText(),[shown,setShown]=useState(false),[dismissed,setDismissed]=useState(''),read=useLegalLoad(api=>shown?api.hrTerms(handoffId):Promise.resolve(null),[handoffId,shown]),data=shown?read.data:null;
 return <Section title={t('الشروط قيد المراجعة (من الموارد البشرية)','The terms under review (from HR)')}>
  <p className="legal-meta">{t('تُقرأ من الموارد البشرية حين تختار عرضها. تتحقق الموارد البشرية من صلاحيتك الحالية؛ ولا تُنسخ إلى الشؤون القانونية.','Loaded from HR when you choose to show them. HR checks your current access; they are not copied into Legal.')}</p>
  {!shown&&<Button tone="secondary" onClick={()=>setShown(true)}>{t('عرض الشروط','Show the terms')}</Button>}
  {shown&&<Button tone="quiet" busy={read.loading} onClick={()=>{setDismissed('');void read.reload();}}>{t('تحديث الشروط','Refresh the terms')}</Button>}
  {shown&&read.loading&&<LoadingShapes variant="record-body"/>}
  {shown&&read.error&&dismissed!==read.error&&<RevealedFailureBanner message={read.error} attempt={1} onRetry={read.retry} onClose={()=>setDismissed(read.error)}/>}
  {data&&read.error&&<p className="legal-note">{t('هذه آخر قراءة للشروط؛ تعذّر تحديثها. أعد المحاولة.','These are the last-read terms; refreshing failed. Try again.')}</p>}
  {data&&!data.terms&&<p>{t('لا توجد شروط في هذه القراءة.','There are no terms in this read.')}</p>}
  {data?.terms&&<div className="legal-form"><p>{t('النسخة','Version')} <bdi>{data.terms.version}</bdi>{data.terms.effective_from?` · ${t('تسري من','effective from')} ${dayText(data.terms.effective_from,language)}`:''}</p>
   {(isAr?data.terms.summary_ar||data.terms.summary_en:data.terms.summary_en||data.terms.summary_ar)&&<p className="legal-text">{isAr?data.terms.summary_ar||data.terms.summary_en:data.terms.summary_en||data.terms.summary_ar}</p>}
   {data.terms.file_id&&<FileLink fileId={data.terms.file_id} name={data.terms.file_name}/>}{data.case?.contested&&<StatusChip tone="sand">{t('خروج متنازع عليه','A contested exit')}</StatusChip>}
  </div>}
 </Section>;
}
