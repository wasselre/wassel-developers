/** DEV-only embedded agreement/matter hold context. Actual source components and original writes use the injected API. */
import {useState} from 'react';
import type {Hold} from '@/lib/legal/api';
import {Button} from '@/components/ui/standard/Button';
import {PageTop} from '@/components/ui/standard/PageTop';
import {ScreenState} from '@/components/ui/standard/States';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {useNarrowScreen} from '@/components/ui/standard/responsive';
import {HoldForm,HoldList} from '@/pages/Legal/HoldsPanel';
import {legalMay} from '@/pages/Legal/designScope';
import {useLegalLoad,useT} from '@/pages/Legal/parts';
export function HoldsPreview({read,context}:{read:()=>Promise<Hold[]>;context:string}){
 const t=useT(),phone=useNarrowScreen(),result=useLegalLoad(()=>read(),[]),[adding,setAdding]=useState(false),[ack,setAck]=useState<{source:Hold[]|null;value:Hold}|null>(null);
 const items=ack?.source===result.data?[ack.value,...(result.data??[]).filter(row=>row.id!==ack.value.id)]:result.data,can=legalMay('legal.holds.manage'),action=can?{label:t('إيقاف مورد','Hold a supplier'),onClick:()=>setAdding(true)}:undefined;
 return <section className="legal-screen"><PageTop title={t('الإيقافات القانونية','Legal holds')} count={items?.length} phone={phone} action={items?.length&&action?<Button onClick={action.onClick}>{action.label}</Button>:undefined}/>{result.data&&result.error&&<RevealedFailureBanner placement="in-place" message={result.error} attempt={1} onRetry={result.retry}/>}<ScreenState status={!items?result.error?/permission|صلاحية/i.test(result.error)?'no-access':'failed':'loading':items.length?'ready':'empty'} loading={{variant:'list'}} failed={{message:result.error,onRetry:result.retry}} noAccess={{message:t('تحتاج صلاحية عرض الاتفاقية أو القضية.','The agreement or matter viewing permission is required.')}} empty={{message:t('ستظهر هنا إيقافات هذا السياق.','Holds in this context will appear here.'),action}}><HoldList holds={items??[]} onChanged={()=>{void result.reload();}}/></ScreenState>{phone&&items?.length&&action?<><div className="legal-bottom-space"/><div className="standard-frame__bottom"><div className="standard-frame__phone-action"><Button fullWidth onClick={action.onClick}>{action.label}</Button></div></div></>:null}{adding&&<HoldForm agreementId={context==='agreement'?'context-agreement':context==='missing-party'?'missing-party':null} partyId={context==='agreement'?'hold-supplier':null} matterId={context==='matter'?'context-matter':null} onClose={()=>setAdding(false)} onDone={value=>{setAdding(false);if(value)setAck({source:result.data,value});void result.reload();}}/>}</section>;
}
