/** Portal file access follows the current original association before and after signing. */
import {useContext,useLayoutEffect,useRef} from 'react';
import {PmApiContext,type Row} from '@/lib/propertyManagement/api';
import {FilePreview} from '@/components/ui/standard/FilePreview';
import {downloadFile,type StandardFile} from '@/components/ui/standard/files';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {pmAuthoritySnapshot} from './designScope';
import {usePmText} from './standardPm';
import {PmPortalFilesContext,pmObservePortal,pmPortalFileKey,pmPortalLifetimeCurrent,pmPortalReadLost} from './pmPortalDesign';
export function PmPortalFilePreview({file,lifetime,onClose,onPortal,onFiles,onUnavailable,retire}:{file:Row;lifetime:string;onClose:()=>void;onPortal:(row:Row)=>void;onFiles:(rows:Row[])=>void;onUnavailable:()=>void;retire:()=>void}){
 const {t}=usePmText(),api=useContext(PmApiContext),signer=useContext(PmPortalFilesContext),authority=pmAuthoritySnapshot(),live=useRef(true),key=pmPortalFileKey(file),latest=useRef({key,onPortal,onFiles,onUnavailable,retire});latest.current={key,onPortal,onFiles,onUnavailable,retire};
 useLayoutEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
 const current=()=>live.current&&pmAuthoritySnapshot()===authority&&pmPortalLifetimeCurrent(lifetime)&&latest.current.key===key,unavailable=()=>new UserFacingError(t('الملف غير متاح في بوابتك الحالية.','The file is unavailable in your current portal.'));
 const fresh=async()=>{if(!current())throw unavailable();try{const portal=await api.portal();if(!current())throw unavailable();const observed=pmObservePortal(portal);latest.current.onPortal(portal);if(observed!==lifetime||!current())throw unavailable();const rows=await api.portalFiles();if(!current())throw unavailable();latest.current.onFiles(rows);const match=rows.find(row=>pmPortalFileKey(row)===key);if(!match){latest.current.onUnavailable();throw unavailable();}return match;}catch(reason){if(current()&&pmPortalReadLost(reason))latest.current.retire();throw reason;}};
 const resolve=async()=>{const row=await fresh();try{const value=await signer.view(String(row.file_id));if(!current())throw unavailable();await fresh();if(!current())throw unavailable();return value.url;}catch(reason){if(current()&&pmPortalReadLost(reason))latest.current.onUnavailable();throw reason;}};
 const download=async()=>{const row=await fresh();try{const value=await signer.download(String(row.file_id));if(!current())throw unavailable();const latestRow=await fresh();if(!current())throw unavailable();downloadFile(value.url,String(latestRow.name??row.name));}catch(reason){if(current()&&pmPortalReadLost(reason))latest.current.onUnavailable();throw reason;}};
 const shown:StandardFile={id:String(file.file_id),name:String(file.name),type:String(file.mime_type),status:'done'};
 return <FilePreview file={shown} onClose={onClose} resolveUrl={resolve} download={download}/>;
}
