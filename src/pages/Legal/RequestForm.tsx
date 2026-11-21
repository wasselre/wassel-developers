/** Five original request controls; one private creation intent and a separately acknowledged optional attachment. */
import {useContext,useRef,useState} from 'react';
import {LegalApiContext,requestKey,type LegalRequestDetail} from '@/lib/legal/api';
import {REQUEST_KIND,riyadhToday,word} from '@/lib/legal/labels';
import {Button} from '@/components/ui/standard/Button';
import {ChoiceButtons} from '@/components/ui/standard/ChoiceButtons';
import {DatePicker} from '@/components/ui/standard/DatePicker';
import {StandardForm,TextField,useStandardForm} from '@/components/ui/standard/Field';
import {Overlay} from '@/components/ui/standard/Overlay';
import {LegalFileBox} from './FileBox';
import {useLegalMemoryDraft} from './designScope';
import {useLegalIntent,LegalIntentFailure} from './intentDesign';
import {createRequestWithFile,emptyRequestStage,type RequestFields,type RequestStage} from './requestCreation';
import {useLegalText} from './legalStandard';
const initialFields=():RequestFields=>({key:requestKey('legal-request'),kind:'advice',subject:'',question:'',due_on:'',file:null});
export function RequestForm({open,onDone,onClose}:{open:boolean;onDone:(id:string)=>void;onClose:()=>void}){
 const {isAr,t}=useLegalText(),api=useContext(LegalApiContext),form=useStandardForm(),pendingRef=useRef(false),[pending,setPending]=useState(false);
 const stageRef=useRef<RequestStage>(emptyRequestStage()),currentRef=useRef<()=>boolean>(()=>false);
 const command:ReturnType<typeof useLegalIntent<RequestFields,LegalRequestDetail>>=useLegalIntent<RequestFields,LegalRequestDetail>('new-request',initialFields,()=>open,(fields):Promise<LegalRequestDetail>=>createRequestWithFile(api,fields,stageRef.current,()=>currentRef.current(),next=>{stageRef.current=next;setStage(next);},isAr),receipt=>{clearStage();onDone(receipt.id);});
 const [stage,setStage,clearStage]=useLegalMemoryDraft<RequestStage>('new-request-stage:'+command.fields.key,emptyRequestStage);stageRef.current=stage;currentRef.current=()=>open&&command.isCurrent();
 const f=command.fields,locked=command.busy||command.frozen||!!stage.request,blocked=command.busy||pending;
 const submit=()=>{if(!open||pendingRef.current||!command.isCurrent()||!command.frozen&&!stage.request&&!form.check())return Promise.resolve(false);return command.run();};
 const close=()=>{if(!blocked){if(command.saved)command.complete();else onClose();}};
 const openCreated=()=>{if(blocked||command.saved||!stage.request||!command.isCurrent())return;const id=stage.request.id;clearStage();command.reviewed(initialFields());onDone(id);};
 return <Overlay open={open} title={t('طلب جديد','New request')} onClose={close} closeBlocked={blocked} primary={{label:stage.request?(stage.attachmentUnknown?t('التحقق من إرفاق الملف','Check the attachment'):t('إرفاق الملف المختار','Attach the chosen file')):t('إرسال للشؤون القانونية','Send to Legal'),busy:command.busy,result:command.saved?'saved':undefined,onResultEnd:command.complete,disabledReason:pending?t('أكمل الملف المختار أو أزله أولاً.','Finish the selected file or remove it first.'):undefined,onClick:async()=>{await submit();}}} secondary={{label:t('تراجع','Back'),onClick:close,disabledReason:blocked?t('انتظر اكتمال الإجراء أو الملف.','Wait for the action or file to finish.'):undefined}}>
 <StandardForm form={form} className="legal-form" onSubmit={()=>{void submit();}}>
 <LegalIntentFailure command={command} retry={submit}/>
 {stage.request&&!command.saved&&<div role="status"><p>{t('أُنشئ الطلب','The request was created')}: <bdi>{stage.request.number}</bdi>. {t('لم يتأكد إرفاق الملف بعد.','The attachment is not confirmed yet.')}</p><Button tone="secondary" disabledReason={blocked?t('انتظر اكتمال الإجراء.','Wait for the action to finish.'):undefined} onClick={openCreated}>{t('فتح الطلب المنشأ','Open the created request')}</Button></div>}
 {command.saved?<p>{t('تأكد إرسال الطلب','The request is confirmed')}: <bdi>{command.receipt?.number}</bdi>{f.file?t(' وإرفاق الملف المختار.',' and the chosen attachment.'):'.'}</p>:<fieldset disabled={locked} className="legal-form">
 <div className="legal-field"><span className="legal-field__label">{t('النوع','Kind')}</span><ChoiceButtons label={t('النوع','Kind')} options={Object.keys(REQUEST_KIND).map(value=>({value,label:word(REQUEST_KIND,value,isAr)}))} value={f.kind} onChange={v=>command.set('kind',v)}/></div>
 <TextField label={t('العنوان','Subject')} value={f.subject} required maxLength={200} dir="auto" validate={v=>v.trim().length<3?t('اكتب ثلاثة أحرف على الأقل.','Write at least three characters.'):undefined} onChange={v=>command.set('subject',v)}/>
 <TextField label={t('ما الذي تريد من الشؤون القانونية النظر فيه؟','What should Legal look at?')} value={f.question} textarea rows={4} required maxLength={4000} dir="auto" validate={v=>v.trim().length<3?t('اكتب ثلاثة أحرف على الأقل.','Write at least three characters.'):undefined} onChange={v=>command.set('question',v)}/>
 <div><DatePicker label={t('مطلوب قبل (اختياري)','Needed by (optional)')} value={f.due_on} onChange={v=>command.set('due_on',v)} min={riyadhToday()} optional clearable/><p className="standard-field__hint">{t('إن تركته فارغاً تحدد الشؤون القانونية موعد ردها من مدة الرد المعتادة.','Left empty, Legal sets its own target from its usual answer time.')}</p></div>
 <LegalFileBox draftKey={'new-request:'+f.key} label={t('إرفاق ملف','Attach a file')} value={f.file} onChange={v=>command.set('file',v)} onPending={v=>{pendingRef.current=v;setPending(v);}} disabledReason={locked?t('انتظر تأكيد الإجراء.','Wait for the action to be confirmed.'):undefined}/>
 </fieldset>}
 </StandardForm></Overlay>;
}
