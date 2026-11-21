/** Observable original portal identity, without inventing a private party ID or a staff permission. */
import {createContext} from 'react';
import type {Row} from '@/lib/propertyManagement/api';
import {signViewUrl,signDownloadUrl} from '@/lib/files/client';
import {pmAuthoritySnapshot,pmRecordReadLost} from './designScope';
export type PmPortalCommand='owner_approve'|'owner_reject'|'tenant_report'|'contractor_quote';
export const PM_PORTAL_WORDS:Record<PmPortalCommand,[string,string]>={owner_approve:['أوافق','I approve'],owner_reject:['لا أوافق','I do not approve'],tenant_report:['بلاغ صيانة','Report a repair'],contractor_quote:['إرسال عرض سعر','Send a quote']};
export const pmPortalReadLost=(reason:unknown)=>pmRecordReadLost(reason)||/\bportal_closed\b|\bsign_in_required\b|WS403/.test(String(reason));
export const pmPortalIdentity=(data:Row)=>JSON.stringify([data.me,['owner','tenant','contractor'].filter(role=>!!data[role])]);
let observed:{authority:string;identity:string;key:string}|null=null,epoch=0;
export function pmObservePortal(data:Row){const authority=pmAuthoritySnapshot(),identity=pmPortalIdentity(data);if(!observed||observed.authority!==authority||observed.identity!==identity)observed={authority,identity,key:String(++epoch)};return observed.key;}
export function pmForgetPortal(){observed=null;epoch++;}
export const pmPortalLifetimeCurrent=(key:string)=>observed?.authority===pmAuthoritySnapshot()&&observed.key===key;
export function pmPortalTarget(kind:PmPortalCommand,data:Row,target:string){const role=kind.startsWith('owner')?'owner':kind==='tenant_report'?'tenant':'contractor',part=data[role] as Row|null;return ((part?.[kind==='tenant_report'?'leases':'requests']??[]) as Row[]).find(row=>row.id===target)??null;}
export function pmPortalAvailable(kind:PmPortalCommand,data:Row,target:string){const row=pmPortalTarget(kind,data,target);if(!row)return false;if(kind.startsWith('owner'))return !!(row.quote as Row|null)?.needs_owner&&(row.quote as Row).status==='submitted';return kind==='tenant_report'?row.status==='active':!['completed','closed','cancelled'].includes(String(row.status));}
export const pmPortalSource=(kind:PmPortalCommand,data:Row,target:string)=>JSON.stringify([pmPortalIdentity(data),pmPortalTarget(kind,data,target)]);
export interface PmPortalFileSigner{view:(id:string)=>Promise<{url:string;original_name:string;mime_type:string}>;download:(id:string)=>Promise<{url:string}>}
export const PmPortalFilesContext=createContext<PmPortalFileSigner>({view:signViewUrl,download:signDownloadUrl});
export const pmPortalFileKey=(row:Row)=>String(row.entity)+':'+String(row.entity_id)+':'+String(row.file_id);
