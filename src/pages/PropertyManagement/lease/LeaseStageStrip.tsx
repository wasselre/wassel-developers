/** Change 3: the lease's stages, always all shown, each holding its original commands (P12, W7, P1.2). */
import type {ReactNode} from 'react';
import {useNavigate} from 'react-router-dom';
import {useFromState} from './returnTo';
import type {Row} from '@/lib/propertyManagement/api';
import {StageStrip,type StageStripStep} from '@/components/ui/standard/StageBar';
import {Button} from '@/components/ui/standard/Button';
import {StatusChip} from '@/components/ui/standard/Chips';
import {LEASE_STATUS,word} from '@/lib/propertyManagement/labels';
import {LEASE_ACTION_WORDS,type LeaseAction} from '../LeaseDecision';
import {pmDay,usePmText} from '../standardPm';
import {MOVE_IN_SINGLE_STEPS,leaseStageAction,leaseStageIndex,leaseStageMain,leaseStages,type LeaseStageKey} from './leaseStages';
import {rentLeaseHref} from './links';
import {LeaseRentRuleLine} from './rentHint';

/** Every command a stage can hold, so a command whose reply was lost keeps its check on its stage after it took effect. */
const STAGE_COMMANDS:Record<LeaseStageKey,LeaseAction[]>={draft:['version_submit','version_approve','version_reject'],approved:['ejar_record','activate'],active:['inspection_in','move_in','end'],moveout:['move_out'],settlement:['inspection_out']};

/** What is true at each stage now; facts only, from the lease read. */
function useStageStatus(row:Row){
 const {t,language}=usePmText(),navigate=useNavigate(),from=useFromState(),current=row.current as Row|null,ejar=row.ejar as Row|null,inspections=(row.inspections??[]) as Row[],outInspection=inspections.find(i=>i.kind==='move_out'&&i.status!=='cancelled'),inInspection=inspections.find(i=>i.kind==='move_in'&&i.status!=='cancelled'),versions=(row.versions??[]) as Row[],waitingVersion=versions.find(v=>v.status==='submitted'),draftVersion=versions.find(v=>v.status==='draft');
 const inspection=(i:Row|undefined)=>i?(i.status==='completed'?t('مكتمل','completed'):t('مفتوح','open')):'';
 return {
  draft:<>{/* The rent rule's reason beside a waiting version, so an approver sees why approval is refused (RV-T10-3). */}{waitingVersion&&<LeaseRentRuleLine lease={String(row.id)}/>}{waitingVersion?<span>{t('النسخة','Version')} <bdi>{String(waitingVersion.version_no)}</bdi> {t('بانتظار الاعتماد','waits for approval')}</span>:draftVersion?<span>{t('النسخة','Version')} <bdi>{String(draftVersion.version_no)}</bdi> {t('مسودة','is a draft')}</span>:current&&current.status==='approved'?<span>{t('النسخة المعتمدة','Approved version')} <bdi>{String(current.version_no)}</bdi></span>:null}</>,
  approved:ejar?<span>{t('رقم إيجار','Ejar number')} <bdi>{String(ejar.number)}</bdi></span>:null,
  active:<>{!!row.starts_on&&<span>{t('يبدأ','Starts')} {pmDay(row.starts_on,language)}</span>}{inInspection&&!row.moved_in_at&&<span>{t('فحص الاستلام','Move-in inspection')}: {inspection(inInspection)}</span>}{!!row.moved_in_at&&<span>{t('سكن في','Moved in')} {pmDay(row.moved_in_at,language)}</span>}</>,
  moveout:<>{!!row.ended_on&&<span>{word(LEASE_STATUS,String(row.status),language==='ar')} {pmDay(row.ended_on,language)}</span>}{!!row.moved_out_at&&<span>{t('خرج في','Moved out')} {pmDay(row.moved_out_at,language)}</span>}</>,
  settlement:<>{outInspection&&<span>{t('فحص التسليم','Move-out inspection')}: {inspection(outInspection)}</span>}{!!row.moved_out_at&&<Button tone="quiet" onClick={()=>navigate(rentLeaseHref(String(row.id)),{state:from})}>{t('التأمين والتسوية في الإيجارات','Deposit and settlement in Rent')}</Button>}</>,
 } satisfies Record<LeaseStageKey,ReactNode>;
}

/** The single-step commands «تسليم الوحدة» replaces on the stages; the lease page lists them under «إجراءات أخرى». */
export const MOVE_OUT_SINGLE_STEPS:LeaseAction[]=['end','move_out','inspection_out'];

export function LeaseStageStrip({row,frozen,busy=false,pending,onAction,onMoveOut,moveOutWaiting,onMoveIn,moveInWaiting}:{row:Row;frozen:boolean;/** A command's dialog is open: the page keeps no main button behind it (P1.2). */busy?:boolean;pending:(kind:LeaseAction)=>boolean;onAction:(kind:LeaseAction)=>void;
 /** Move-out in one task («تسليم الوحدة»), set while the move-out is open. */onMoveOut?:()=>void;
 /** Why «تسليم الوحدة» waits: its first remaining step needs a permission this person lacks (said once, on the button). */moveOutWaiting?:string;
 /** Move-in in one task («استلام الوحدة»), set while the lease is approved or running and nobody has moved in. */onMoveIn?:()=>void;
 /** Why «استلام الوحدة» waits: its first remaining step needs a permission this person lacks. */moveInWaiting?:string}){
 const {t,isAr}=usePmText(),index=leaseStageIndex(row),status=useStageStatus(row);
 if(index===null)return <StatusChip tone="quiet">{word(LEASE_STATUS,String(row.status),isAr)}</StatusChip>;
 // «تسليم الوحدة» sits on the current stage (a later stage offers no usable command): on a running lease beside its other
 // commands, secondary; once the lease has ended it is the stage's main command and the separate move-out and move-out
 // inspection commands stay beside it, secondary. «استلام الوحدة» sits on the current stage too and is its main command
 // while it is offered (approved or running, nobody moved in); the single start, move-in inspection and move-in steps
 // move to «إجراءات أخرى». While it waits (no Ejar number, too early, a step this person may not do) it stays, greyed with
 // its reason, and the stage's next usable command (typing the Ejar number) is main beside it (UI-MI-1).
 const moveOut=!frozen&&!!onMoveOut,moveIn=!frozen&&!!onMoveIn,stageMain=frozen||busy?null:leaseStageMain(row,{moveIn,moveOut,moveInWaits:!!moveInWaiting});
 const moveOutMain=stageMain==='move_out_task',moveInMain=stageMain==='move_in_task';
 const main=stageMain==='move_in_task'||stageMain==='move_out_task'?null:stageMain,stages=leaseStages(row);
 const taskSteps=[...(moveOut?MOVE_OUT_SINGLE_STEPS:[]),...(moveIn?MOVE_IN_SINGLE_STEPS:[])];
 const steps:StageStripStep[]=stages.map((stage,at)=>{
  // Later stages show their first command, grey, with what it waits for; the current stage shows all of its own.
  // After a confirmed action no command shows until the lease is read again (no stale write entry point).
  // An action whose reply was lost keeps its «Check the earlier action» entry wherever its stage now is: the lost
  // write may have moved the lease past that stage, and the check must stay reachable (property.mjs lost-* cases).
  // With «تسليم الوحدة» offered, it is the move-out's stage command and the single-step end, move-out and move-out
  // inspection commands move to «إجراءات أخرى» (round 1, fix 8). A later stage that held one of them shows «تسليم الوحدة»
  // grey with what that stage waits for, as every later stage shows its first command (owner rule 3).
  const own=stage.actions.filter(action=>!taskSteps.includes(action.kind));
  // A later stage whose first command «استلام الوحدة» replaces shows it, grey, as its first command (RV-MI-3).
  const receiveLater=moveIn&&at>index&&MOVE_IN_SINGLE_STEPS.includes(stage.actions[0]?.kind as LeaseAction);
  const base=frozen||at<index||receiveLater?[]:at===index?own:own.slice(0,1),lostHere=STAGE_COMMANDS[stage.key].filter(kind=>pending(kind)&&!base.some(action=>action.kind===kind));
  const shown=[...base,...lostHere.map(kind=>leaseStageAction(row,kind))];
  const buttons=shown.map(action=>{const check=pending(action.kind),usable=action.available||check;return <Button key={action.kind} tone={action.kind===main&&!check?'main':action.kind==='version_reject'?'quiet':'secondary'} disabledReason={usable?undefined:t(...action.waiting!)} onClick={()=>onAction(action.kind)}>{check?t('التحقق من الإجراء السابق','Check the earlier action')+': ':''}{t(...LEASE_ACTION_WORDS[action.kind])}</Button>;});
  const replaced=moveOut&&at>index&&!frozen?stage.actions.find(action=>MOVE_OUT_SINGLE_STEPS.includes(action.kind)):undefined;
  if(replaced&&!own.length)buttons.unshift(<Button key="move_out_task" tone="secondary" disabledReason={t(...(replaced.waiting??['ينتظر المرحلة السابقة.','Waits for the stage before.']))} onClick={onMoveOut}>{t('تسليم الوحدة','Hand back the unit')}</Button>);
  if(moveOut&&at===index)buttons.unshift(<Button key="move_out_task" tone={moveOutMain?'main':'secondary'} disabledReason={moveOutWaiting} onClick={onMoveOut}>{t('تسليم الوحدة','Hand back the unit')}</Button>);
  if(receiveLater)buttons.unshift(<Button key="move_in_task" tone="secondary" disabledReason={t('يُستلم من المرحلة السابقة أعلاه.','Received at the stage above.')} onClick={onMoveIn}>{t('استلام الوحدة','Receive the unit')}</Button>);
  if(moveIn&&at===index)buttons.unshift(<Button key="move_in_task" tone={moveInMain?'main':'secondary'} disabledReason={moveInWaiting} onClick={onMoveIn}>{t('استلام الوحدة','Receive the unit')}</Button>);
  return {key:stage.key,name:t(...stage.name),status:status[stage.key],action:buttons.length?<>{buttons}</>:undefined};
 });
 return <StageStrip compact label={t('مراحل العقد','Lease stages')} current={index} steps={steps}/>;
}
