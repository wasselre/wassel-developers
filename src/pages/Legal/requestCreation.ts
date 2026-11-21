/** Create is idempotent by its existing key; the optional file binding has separate read-only recovery. */
import type {LegalApi,LegalRequestDetail,LegalFile} from '@/lib/legal/api';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {confirmedLegalRefusal} from './receiptDesign';
import type {LegalUpload} from './FileBox';
export interface RequestFields{key:string;kind:string;subject:string;question:string;due_on:string;file:LegalUpload|null}
export interface RequestStage{request:LegalRequestDetail|null;attachmentUnknown:boolean;attachment:LegalFile|null}
export const emptyRequestStage=():RequestStage=>({request:null,attachmentUnknown:false,attachment:null});
export async function createRequestWithFile(api:LegalApi,fields:RequestFields,initial:RequestStage,current:()=>boolean,cache:(stage:RequestStage)=>void,ar:boolean):Promise<LegalRequestDetail>{
 let stage=initial;
 const save=(value:RequestStage)=>{stage=value;if(current())cache(value);};
 const check=()=>{if(!current())throw new UserFacingError(ar?'تغيّرت الصفحة. افتح الطلب من جديد.':'The page changed. Open the request again.');};
 const detail=(value:LegalRequestDetail)=>{if(!value?.id||typeof value.number!=='string'||!Array.isArray(value.files)||typeof value.can?.attach!=='boolean')throw new Error('Unconfirmed request receipt');return value;};
 if(!stage.request){check();const request=detail(await api.submitRequest({kind:fields.kind,subject:fields.subject,question:fields.question,due_on:fields.due_on||null},fields.key));check();save({...stage,request});}
 const created=stage.request!;
 if(!fields.file)return created;
 check();
 // A known file ACK is already positive evidence. Refresh failure cannot turn it into another upload/binding.
 if(stage.attachment)return {...created,files:[...created.files.filter(f=>f.file_id!==stage.attachment!.file_id),stage.attachment]};
 const fresh=detail(await api.request(created.id));check();save({...stage,request:fresh});
 const existing=fresh.files.find(file=>file.file_id===fields.file!.id);
 if(existing){save({...stage,attachment:existing,attachmentUnknown:false});return fresh;}
 if(stage.attachmentUnknown)throw new UserFacingError(ar?'أُنشئ الطلب، لكن هذه القراءة لم تؤكد إرفاق الملف. لم نرفعه أو نرفقه مرة أخرى.':'The request was created, but this read has not confirmed the attachment. It has not been uploaded or attached again.');
 if(!fresh.can.attach)throw new UserFacingError(ar?'أُنشئ الطلب؛ لم يعد إرفاق الملف متاحاً. افتح الطلب لقراءة حالته الحالية.':'The request was created; attaching the file is no longer available. Open the request to read its current state.');
 save({...stage,attachmentUnknown:true});
 let attached:LegalFile;
 try{attached=await api.attach('request',created.id,fields.file.id,fields.file.sha256,null);}
 catch(reason){if(current()&&confirmedLegalRefusal(reason))save({...stage,attachmentUnknown:false});throw reason;}
 check();if(!attached?.id||attached.file_id!==fields.file.id)throw new Error('Unconfirmed request attachment receipt');
 const request={...fresh,files:[...fresh.files.filter(f=>f.file_id!==attached.file_id),attached]};
 save({request,attachment:attached,attachmentUnknown:false});return request;
}
