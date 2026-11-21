/** Existing private-file authorization and original download action, presented over the current Finance page. */
import {createContext,useContext,useEffect,useRef,useState,type ReactNode} from 'react';
import {FinApiContext} from '@/lib/finance/api';
import {signViewUrl} from '@/lib/files/client';
import {Button,type ButtonProps} from '@/components/ui/standard/Button';
import {FilePreview} from '@/components/ui/standard/FilePreview';
import type {StandardFile} from '@/components/ui/standard/files';
import {useStandardLanguage} from '@/components/ui/standard/language';
import {financeAuthoritySnapshot,useFinanceAuthorityKey} from './designForms';
interface ViewFile{url:string;original_name:string;mime_type:string}
export const FinanceFileViewContext=createContext<(id:string)=>Promise<ViewFile>>(signViewUrl);
export function useFinanceFilePreview(){
 const view=useContext(FinanceFileViewContext),api=useContext(FinApiContext),scope=useFinanceAuthorityKey(['procurement']),ar=useStandardLanguage()==='ar';
 const [state,setState]=useState<{scope:string;file:StandardFile}|null>(null),active=useRef<{scope:string;id:string}|null>(null),latest=useRef(scope),mounted=useRef(true);latest.current=scope;
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;active.current=null;};},[]);
 const close=()=>{active.current=null;setState(null);};
 const open=(id:string,name?:string)=>{active.current={scope,id};setState({scope,file:{id,name:name|| (ar?'ملف مرفق':'Attached file'),status:'done'}});};
 const current=(target:StandardFile)=>mounted.current&&active.current?.id===target.id&&active.current.scope===scope&&latest.current===scope&&financeAuthoritySnapshot(['procurement'])===scope;
 const file=state?.scope===scope?state.file:null;
 const preview=<FilePreview replace file={file} onClose={close} resolveUrl={async target=>{if(!current(target))throw new Error('file_view_scope_changed');const result=await view(target.id);if(!current(target))throw new Error('file_view_scope_changed');setState(old=>old?.scope===scope&&old.file.id===target.id?{...old,file:{...old.file,name:result.original_name,type:result.mime_type}}:old);return result.url;}} download={async target=>{if(current(target))await api.openFile(target.id);}}/>;
 return {open,preview};
}
export function FinanceFileButton({fileId,name,children,...props}:Omit<ButtonProps,'onClick'>&{fileId:string;name?:string;children?:ReactNode}){
 const file=useFinanceFilePreview();return <><Button tone="quiet" {...props} onClick={()=>file.open(fileId,name)}>{children??name}</Button>{file.preview}</>;
}
