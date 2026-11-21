import type {Note,HistoryRow,Obligation} from '@/lib/legal/api';
import {HISTORY_ACTION,OBLIGATION_STATUS,SYSTEM_REASONS,riyadhToday,personName,word} from '@/lib/legal/labels';
import {DataList,type DataRow} from '@/components/ui/standard/DataList';
import type {RecordListControl} from './recordNavigation';
import {dayText,momentText,lateText,daysLate,useLegalText} from './legalStandard';
export function RecordNotes({notes,listControl}:{listControl:RecordListControl;notes:Note[]}){
 const {t,isAr,language}=useLegalText();interface Row extends DataRow{note:Note}
 return <DataList {...listControl} rows={notes.map(note=>({id:note.id,note}) as Row)} columns={[{key:'body',label:t('الملاحظة','Note'),kind:'text',primary:true,phone:'title',value:row=>row.note.body},{key:'by',label:t('كتبها','Written by'),kind:'text',phone:'fact',value:row=>personName(row.note.by,isAr)},{key:'at',label:t('التاريخ','Date'),kind:'date',phone:'fact',value:row=>row.note.at,render:row=>momentText(row.note.at,language)}]}/>;
}
export function RecordHistory({history,listControl}:{listControl:RecordListControl;history:HistoryRow[]}){
 const {t,isAr,language}=useLegalText();interface Row extends DataRow{event:HistoryRow}
 return <>{history.length>=200&&<p className="legal-note">{t('تعرض القراءة أحدث 200 تغيير متاح. العدد يخص هذه القراءة.','This read shows the latest 200 available changes. The count covers this read.')}</p>}<DataList {...listControl} rows={history.map((event,index)=>({id:event.at+':'+index,event}) as Row)} columns={[{key:'action',label:t('ما حدث','What happened'),kind:'text',primary:true,phone:'title',value:row=>word(HISTORY_ACTION,row.event.action,isAr)},{key:'who',label:t('الشخص','Person'),kind:'text',phone:'fact',value:row=>personName(row.event.by,isAr)},{key:'reason',label:t('السبب','Reason'),kind:'text',phone:'fact',value:row=>row.event.reason?word(SYSTEM_REASONS,row.event.reason,isAr):'—'},{key:'when',label:t('التاريخ','Date'),kind:'date',phone:'fact',value:row=>row.event.at,render:row=>momentText(row.event.at,language)}]}/></>;
}

export function RecordDuties({duties,onOpen,listControl}:{listControl:RecordListControl;duties:Obligation[];onOpen:(id:string)=>void}){
 const {t,isAr,language}=useLegalText();interface Row extends DataRow{duty:Obligation}
 const rows:Row[]=duties.map(duty=>({id:duty.id,duty}));
 return <DataList {...listControl} rows={rows} onOpen={row=>onOpen(row.id)} quietRow={row=>row.duty.status!=='open'} lateReason={row=>row.duty.status==='open'&&row.duty.overdue?lateText(Math.max(1,daysLate(row.duty.due_on,riyadhToday())),language):undefined} columns={[{key:'title',label:t('الالتزام','Duty'),kind:'text',primary:true,phone:'title',value:row=>row.duty.title},{key:'owner',label:t('المسؤول','Owner'),kind:'text',phone:'fact',value:row=>personName(row.duty.owner,isAr)},{key:'date',label:t('الموعد','Due'),kind:'date',phone:'fact',value:row=>row.duty.due_on,render:row=>dayText(row.duty.due_on,language)},{key:'status',label:t('الحالة','Status'),kind:'status',phone:'chip',value:row=>({label:word(OBLIGATION_STATUS,row.duty.status,isAr),tone:row.duty.status==='open'?row.duty.overdue?'danger':'sand':row.duty.status==='done'?'success':'quiet'})}]}/>;
}
