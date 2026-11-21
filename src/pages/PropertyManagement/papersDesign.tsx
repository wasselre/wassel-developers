/** Original file reads and signing, with a DEV-injectable boundary for offline rendered checks. */
import {createContext} from 'react';
import type {PmPaper} from '@/lib/files/reach';
import {supabase} from '@/lib/supabase';
import {signViewUrl,signDownloadUrl} from '@/lib/files/client';
import {pmRecordReadLost} from './designScope';
export interface PmPapersApi{read:()=>Promise<PmPaper[]>;view:(id:string)=>Promise<{url:string;original_name:string;mime_type:string}>;download:(id:string)=>Promise<{url:string}>}
// Same original RPC and DTO. The screen owns safe failure/retry instead of the legacy reader's raw global error toast.
const readPapers=async():Promise<PmPaper[]>=>{if(!supabase)throw new Error('Property papers are unavailable');const {data,error}=await supabase.rpc('app_pm_papers');if(error)throw new Error(error.message);return (Array.isArray(data)?data:[]) as PmPaper[];};
export const PmPapersContext=createContext<PmPapersApi>({read:readPapers,view:signViewUrl,download:signDownloadUrl});
export const pmPaperKey=(paper:PmPaper)=>paper.entity+':'+paper.entity_id+':'+paper.file_id;
export const pmPapersReadLost=(reason:unknown)=>pmRecordReadLost(reason)||/\bnot_allowed\b|\bsign_in_required\b|WS403/.test(String(reason));
export const PM_PAPER_ENTITIES:Record<string,[string,string]>={unit:['وحدة','Unit'],building:['مبنى','Building'],party:['شخص','Person'],agreement:['اتفاقية','Agreement'],lease:['عقد إيجار','Lease'],application:['طلب إيجار','Application'],inspection:['معاينة','Inspection'],request:['صيانة','Repair'],quote:['عرض سعر','Quote'],receipt:['إيصال','Receipt'],deposit:['تأمين','Deposit'],bill:['فاتورة','Bill'],statement:['كشف حساب','Statement'],settlement:['تسوية','Settlement']};
