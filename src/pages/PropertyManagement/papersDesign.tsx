/** Original file reads and signing, with a DEV-injectable boundary for offline rendered checks. */
import {createContext} from 'react';
import type {PmPaper} from '@/lib/files/reach';
import {supabase} from '@/lib/supabase';
import {signViewUrl,signDownloadUrl} from '@/lib/files/client';
import {pmRecordReadLost} from './designScope';
/** What app_pm_papers_page is asked: one kind of record, one record, one file, words in the name or «يخص», and the order. */
export interface PmPapersFilters{entity?:string;entity_id?:string;file_id?:string;q?:string;order?:'newest'|'oldest'}
/** One page of papers: the rows, how many match over every page, and how many the person sees per kind of record. */
export interface PmPapersPage{rows:PmPaper[];total:number;kinds:Record<string,number>}
/**
 * `page` reads one page on the server (app_pm_papers_page, pm-papers-paging 8 Dec 2026); `read` is the whole list
 * (app_pm_papers), kept for a stand-in that has only it: `pmPapersPage` then works the page out from it by the same rules.
 */
export interface PmPapersApi{read:()=>Promise<PmPaper[]>;page?:(filters:PmPapersFilters,limit:number,offset:number)=>Promise<PmPapersPage>;view:(id:string)=>Promise<{url:string;original_name:string;mime_type:string}>;download:(id:string)=>Promise<{url:string}>}
// Same original RPC and DTO. The screen owns safe failure/retry instead of the legacy reader's raw global error toast.
const readPapers=async():Promise<PmPaper[]>=>{if(!supabase)throw new Error('Property papers are unavailable');const {data,error}=await supabase.rpc('app_pm_papers');if(error)throw new Error(error.message);return (Array.isArray(data)?data:[]) as PmPaper[];};
// A database the paging migration has not reached yet has no app_pm_papers_page: that page is then worked out from the
// whole list, as before paging (RV-PP-2), instead of failing the card.
const pageMissing=(error:{code?:string;message?:string})=>error.code==='PGRST202'||/could not find the function/i.test(String(error.message));
const readPage=async(filters:PmPapersFilters,limit:number,offset:number):Promise<PmPapersPage>=>{if(!supabase)throw new Error('Property papers are unavailable');const {data,error}=await supabase.rpc('app_pm_papers_page',{p_filters:filters,p_limit:limit,p_offset:offset});if(error&&pageMissing(error))return pageFromList(await readPapers(),filters,limit,offset);if(error)throw new Error(error.message);const value=(data??{}) as Partial<PmPapersPage>;return {rows:Array.isArray(value.rows)?value.rows:[],total:Number(value.total)||0,kinds:value.kinds&&typeof value.kinds==='object'?value.kinds:{}};};
/** The real reads and signing, the context's default. Exported for tests. */
export const pmPapersServer:PmPapersApi={read:readPapers,page:readPage,view:signViewUrl,download:signDownloadUrl};
export const PmPapersContext=createContext<PmPapersApi>(pmPapersServer);
/** Newest first (or oldest). The sort is stable, so equal times keep `read`'s own order, as the list showed them before paging. */
const paperOrder=(oldest:boolean)=>(a:PmPaper,b:PmPaper)=>{const at=String(a.added_at).localeCompare(String(b.added_at));return oldest?at:-at;};
/** The words of a search found in a paper's name or what it is attached to, any case (app_pm_papers_page's `q`). */
export const pmPaperMatches=(paper:PmPaper,words:string)=>{const needle=words.trim().toLocaleLowerCase();return !needle||[paper.name,paper.label??''].join(' ').toLocaleLowerCase().includes(needle);};
/** One page of papers: from the server, or worked out from `read` by app_pm_papers_page's rules for a stand-in with only `read`. */
export async function pmPapersPage(api:PmPapersApi,filters:PmPapersFilters,limit:number,offset=0):Promise<PmPapersPage>{
 const size=Math.min(Math.max(Math.trunc(limit)||1,1),500),skip=Math.max(Math.trunc(offset)||0,0),clean=Object.fromEntries(Object.entries(filters).filter(([,value])=>value)) as PmPapersFilters;
 return api.page?api.page(clean,size,skip):pageFromList(await api.read(),clean,size,skip);
}
/** app_pm_papers_page's answer worked out from the whole list (app_pm_papers' rows). */
function pageFromList(papers:readonly PmPaper[],filters:PmPapersFilters,size:number,skip:number):PmPapersPage{
 const seen=papers.filter(paper=>(!filters.entity_id||paper.entity_id===filters.entity_id)&&(!filters.file_id||paper.file_id===filters.file_id));
 const kinds:Record<string,number>={};for(const paper of seen)kinds[paper.entity]=(kinds[paper.entity]??0)+1;
 const matched=seen.filter(paper=>(!filters.entity||paper.entity===filters.entity)&&pmPaperMatches(paper,filters.q??'')).sort(paperOrder(filters.order==='oldest'));
 return {rows:matched.slice(skip,skip+size),total:matched.length,kinds};
}
/**
 * The list from its start up to `want` rows, read a page at a time after the rows `have` already holds (at most 500 a
 * call, app_pm_papers_page's bound), so «عرض المزيد» reads only the next rows and every paper stays reachable. It stops
 * when the server answers fewer rows than asked. Every row the server sends is kept: one record may hold the same file
 * more than once (TEST: 1,239 attachments on 308 record-and-file pairs), and app_pm_papers listed each of them, so the
 * next page starts after the rows already read (RV-PP-5: dropping repeats left the offset behind and ended the list).
 * The total and the kinds are the last answer's.
 */
export async function pmPapersUpTo(api:PmPapersApi,filters:PmPapersFilters,want:number,have?:PmPapersPage):Promise<PmPapersPage>{
 const rows=[...(have?.rows??[])];let total=have?.total??0,kinds=have?.kinds??{},first=!have;
 while(first||rows.length<want){
  first=false;const ask=Math.min(Math.max(want-rows.length,1),500),next=await pmPapersPage(api,filters,ask,rows.length);
  total=next.total;kinds=next.kinds;rows.push(...next.rows);
  if(next.rows.length<ask)break;
 }
 return {rows,total,kinds};
}
/**
 * A key per row for a list: the paper's own key (`pmPaperKey`, what the address and the preview name), and for the
 * same file on the same record again, that key with its place among the repeats («~2», «~3»), so no two rows share one.
 */
export function pmPaperRowIds(papers:readonly PmPaper[]):string[]{
 const seen=new Map<string,number>();
 return papers.map(paper=>{const key=pmPaperKey(paper),n=(seen.get(key)??0)+1;seen.set(key,n);return n===1?key:key+'~'+n;});
}
/** The record and file a paper key names (`pmPaperKey`), to read that one paper again. */
export const pmPaperFilters=(key:string):PmPapersFilters|null=>{const [entity,entity_id,file_id]=key.split(':');return entity&&entity_id&&file_id?{entity,entity_id,file_id}:null;};
export const pmPaperKey=(paper:PmPaper)=>paper.entity+':'+paper.entity_id+':'+paper.file_id;
export const pmPapersReadLost=(reason:unknown)=>pmRecordReadLost(reason)||/\bnot_allowed\b|\bsign_in_required\b|WS403/.test(String(reason));
export const PM_PAPER_ENTITIES:Record<string,[string,string]>={unit:['وحدة','Unit'],building:['مبنى','Building'],party:['شخص','Person'],agreement:['اتفاقية','Agreement'],lease:['عقد إيجار','Lease'],application:['طلب إيجار','Application'],inspection:['معاينة','Inspection'],request:['صيانة','Repair'],quote:['عرض سعر','Quote'],receipt:['إيصال','Receipt'],deposit:['تأمين','Deposit'],bill:['فاتورة','Bill'],statement:['كشف حساب','Statement'],settlement:['تسوية','Settlement']};
