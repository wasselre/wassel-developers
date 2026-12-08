/**
 * P9.4: signing is on demand, actor-bound and preceded by a current read of this paper: the same paged read as the lists
 * (app_pm_papers_page) asked for this one record and file, so it answers by app_pm_papers' rules without reading every paper.
 * `onObserved` gets the paper as read now, or null when it is not there any more.
 */
import {useContext,useLayoutEffect,useRef} from 'react';
import type {PmPaper} from '@/lib/files/reach';
import {FilePreview} from '@/components/ui/standard/FilePreview';
import {downloadFile,type StandardFile} from '@/components/ui/standard/files';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {pmAuthoritySnapshot,usePmAuthorityKey} from './designScope';
import {usePmText} from './standardPm';
import {PmPapersContext,pmPaperKey,pmPapersPage,pmPapersReadLost} from './papersDesign';
export function PmPaperPreview({paper,onClose,onObserved,onUnavailable,retire}:{paper:PmPaper;onClose:()=>void;onObserved:(row:PmPaper|null)=>void;onUnavailable:()=>void;retire:()=>void}){
 const {t}=usePmText(),api=useContext(PmPapersContext),scope=usePmAuthorityKey(),live=useRef(true),key=pmPaperKey(paper),latest=useRef({key,onObserved,onUnavailable,retire});latest.current={key,onObserved,onUnavailable,retire};
 useLayoutEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
 const current=()=>live.current&&pmAuthoritySnapshot()===scope&&latest.current.key===key;
 const unavailable=()=>new UserFacingError(t('الملف غير متاح في القراءة الحالية.','The file is unavailable in the current read.'));
 const fresh=async()=>{if(!current())throw unavailable();let row:PmPaper|undefined;try{row=(await pmPapersPage(api,{entity:paper.entity,entity_id:paper.entity_id,file_id:paper.file_id},1)).rows.find(value=>pmPaperKey(value)===key);}catch(reason){if(current()&&pmPapersReadLost(reason))latest.current.retire();throw reason;}if(!current())throw unavailable();latest.current.onObserved(row??null);if(!row){latest.current.onUnavailable();throw unavailable();}return row;};
 const resolve=async()=>{const row=await fresh();try{const value=await api.view(row.file_id);if(!current())throw unavailable();return value.url;}catch(reason){if(current()&&pmPapersReadLost(reason))latest.current.onUnavailable();throw reason;}};
 const download=async()=>{const row=await fresh();try{const value=await api.download(row.file_id);if(!current())throw unavailable();downloadFile(value.url,row.name);}catch(reason){if(current()&&pmPapersReadLost(reason))latest.current.onUnavailable();throw reason;}};
 const file:StandardFile={id:paper.file_id,name:paper.name,type:paper.mime_type,status:'done'};
 return <FilePreview file={file} onClose={onClose} resolveUrl={resolve} download={download}/>;
}
