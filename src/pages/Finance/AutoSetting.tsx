/** Ordinary scalar settings save on user commitment; restoring a draft never writes. */
import {useRef,useState} from 'react';
import type {FinanceSettings} from '@/lib/finance/api';
import {Button} from '@/components/ui/standard/Button';
import {TextField} from '@/components/ui/standard/Field';
import {DecimalMoneyField} from '@/components/ui/standard/DecimalMoneyField';
import {SelectField} from '@/components/ui/standard/SelectField';
import {DatePicker} from '@/components/ui/standard/DatePicker';
import {useScopedDraft} from '@/components/ui/standard/useScopedDraft';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {BASIS,word} from '@/lib/finance/labels';
import {financeMay} from './designForms';
import {FinanceReceiptFailure,financeRetry,useFinanceReceipt} from './receiptDesign';
import {useFinApi,useIsAr,useT} from './parts';
export type ScalarSetting='budget_basis'|'default_vat_rate'|'price_tolerance'|'closed_until';
export function AutoSetting({setting,s,serialize,onPending,onSaved}:{setting:ScalarSetting;s:FinanceSettings;serialize:<T>(work:()=>Promise<T>)=>Promise<T>;onPending:(delta:number)=>void;onSaved:(settings:FinanceSettings)=>void}){
 const api=useFinApi(),t=useT(),ar=useIsAr(),initial=String(s[setting]??''),[canonical,setCanonical]=useState(initial),[observed,setObserved]=useState<string|null>(null),intent=useRef(initial),edited=useRef(false);
 const allowed=()=>s.can.settings&&financeMay('finance.settings');
 const [value,setValue,clear,flush]=useScopedDraft(`finance-controls-scalar-${setting}`,initial,{ready:true,canEdit:allowed(),version:initial,authorize:allowed,clean:raw=>typeof raw==='string'?raw:initial});
 const command=useFinanceReceipt<FinanceSettings>(allowed,result=>{const saved=String(result[setting]??'');setCanonical(saved);clear(value,saved);setObserved(null);edited.current=false;onSaved(result);});
 const valid=(raw:string)=>setting==='budget_basis'?['total','before_vat'].includes(raw):setting==='closed_until'?!raw||/^\d{4}-\d{2}-\d{2}$/.test(raw):/^\d+(?:\.\d{1,2})?$/.test(raw)&&Number.isFinite(Number(raw))&&Number(raw)>=0&&(setting!=='default_vat_rate'||Number(raw)<=100);
 const equal=(left:string,right:string)=>setting==='default_vat_rate'||setting==='price_tolerance'?valid(left)&&valid(right)&&Number(left)===Number(right):left===right;
 const save=async(next=value,automatic=false)=>{
  if(automatic&&(!edited.current||command.error))return false;
  if(command.busy||!allowed()||!valid(next))return false;
  if(!command.uncertain&&!command.error&&equal(next,canonical))return true;
  flush();intent.current=next;
  onPending(1);try{return await command.run(()=>serialize(()=>api.saveSettings({[setting]:setting==='closed_until'?(next||null):next})),async()=>{
   const result=await api.settings(),saved=String(result[setting]??'');setObserved(saved);
   if(!equal(saved,intent.current))throw new UserFacingError(t('القيمة المسجلة مختلفة. راجعها قبل تغيير جديد؛ إدخالك ما زال هنا.','The saved value is different. Review it before a new change; your entry is still here.'));
   return result;
  });}finally{onPending(-1);}
 };
 const change=(next:string)=>{if(!command.busy&&!command.uncertain){edited.current=true;setValue(next);}};
 const commit=(next:string)=>{change(next);void save(next,true);};
 const label=setting==='budget_basis'?t('أساس الميزانية','Budget basis'):setting==='default_vat_rate'?t('نسبة الضريبة المقترحة %','VAT rate offered %'):setting==='price_tolerance'?t('هامش السعر المقبول (ر.س لكل وحدة)','Price tolerance (SAR per unit)'):t('الفترة مقفلة حتى','Closed until');
 const disabled=!allowed()||command.busy||command.uncertain;
 const invalid=t('أدخل قيمة صحيحة غير سالبة بمنزلتين عشريتين كحد أقصى.','Enter a valid nonnegative value with at most two decimal places.');
 return <section className="finance-control-auto" aria-label={label}>
  <FinanceReceiptFailure command={command} retry={()=>financeRetry(()=>save())}/>
  {setting==='budget_basis'?<SelectField label={label} value={value} disabled={disabled} options={['total','before_vat'].map(key=>({value:key,label:word(BASIS,key,ar)}))} onChange={commit}/>:setting==='closed_until'?<DatePicker label={label} value={value} max={new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Riyadh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())} allowPast past={false} optional clearable disabled={disabled} onChange={commit}/>:setting==='price_tolerance'?<DecimalMoneyField label={label} value={value} disabled={disabled} onChange={change} onBlur={()=>{void save(value,true);}} validate={raw=>valid(raw)?undefined:invalid}/>:<TextField label={label} value={value} dir="ltr" inputMode="decimal" disabled={disabled} onChange={change} onBlur={()=>{void save(value,true);}} validate={raw=>valid(raw)?undefined:t('أدخل نسبة من 0 إلى 100 بمنزلتين عشريتين كحد أقصى.','Enter a rate from 0 to 100 with at most two decimal places.')}/>}
  <p>{setting==='budget_basis'?t('هل تُحسب الضريبة من الميزانية؟ يمكن لكل مشروع اختيار غيره.','Does VAT count against the budget? Each project can choose otherwise.'):setting==='default_vat_rate'?t('النسبة المقترحة للفواتير الجديدة؛ لا تتغير الفواتير السابقة.','The suggested rate for new bills; earlier bills stay as they are.'):setting==='price_tolerance'?t('فرق سعر الوحدة عن الأمر الذي لا يوقف الفاتورة.','How far a unit price may exceed the order before a bill holds.'):t('الترحيل قبل هذا التاريخ يُعلَّم؛ لا يتغير تاريخه.','Postings before this date are flagged; their dates stay as entered.')}</p>
  <Button tone="quiet" busy={command.busy} result={command.saved?'saved':undefined} disabledReason={!allowed()?t('تحتاج صلاحية إعدادات المالية.','Finance settings permission is required.'):command.uncertain?t('تحقق من نتيجة المحاولة السابقة أولاً.','Check the previous result first.'):!valid(value)?invalid:undefined} onClick={async()=>{await save();}}>{equal(value,canonical)?t('يُحفظ تلقائياً','Saves automatically'):t('حفظ التغيير','Save change')}</Button>
  {command.uncertain&&observed!==null&&<div><p>{t('القيمة المسجلة الآن','Currently saved')}: <bdi>{setting==='budget_basis'?word(BASIS,observed,ar):observed||'—'}</bdi></p><Button tone="secondary" disabled={command.busy} onClick={()=>{command.reviewed();setCanonical(observed);clear(value,observed);setObserved(null);}}>{t('استخدام القيمة المسجلة','Use the saved value')}</Button></div>}
 </section>;
}
