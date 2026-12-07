/** Same device-local wall time -> ISO conversion as the original datetime-local input; every minute remains valid. */
import {DateTimePicker} from '@/components/ui/standard/DateTimePicker';
import {Button} from '@/components/ui/standard/Button';
import {TextField} from '@/components/ui/standard/Field';
import {usePmMemoryDraft} from './designScope';
import {usePmText} from './standardPm';
const validMinute=(value:string)=>/^([01]\d|2[0-3]):[0-5]\d$/.test(value);
/** defaultTime: the time a newly chosen day starts on (viewings use office hours instead of midnight). */
export function PmAppointmentField({draftKey,value,onChange,disabled=false,defaultTime}:{draftKey:string;value:string;onChange:(value:string)=>void;disabled?:boolean;defaultTime?:string}){
 const {t}=usePmText(),[precise,setPrecise]=usePmMemoryDraft<boolean>('appointment-precise:'+draftKey,()=>false),[exact,setExact]=usePmMemoryDraft<string>('appointment-minute:'+draftKey,()=>value.slice(11,16)),minute=value.slice(11,16),zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
 const times=Array.from({length:48},(_,i)=>String(Math.floor(i/2)).padStart(2,'0')+':'+(i%2?'30':'00'));if(validMinute(minute)&&!times.includes(minute))times.push(minute);times.sort();
 return <div className="pm-standard__form"><DateTimePicker label={t('الموعد','When')} value={value} onChange={at=>{onChange(at);setExact(at.slice(11,16));}} allowPast disabled={disabled} from="00:00" to="23:59" slots={times.map(time=>({time}))} defaultTime={defaultTime}/><p className="pm-standard__note">{t('يُدخل الموعد بتوقيت جهازك','Enter the appointment in your device time zone')}: <bdi>{zone}</bdi>. {t('يُعرض الموعد المحفوظ بتوقيت الرياض. لا تتحقق هذه القائمة من انشغال الوحدة أو الموظفين.','The saved appointment is shown in Riyadh time. This list does not check unit or staff availability.')}</p><Button tone="quiet" disabled={disabled} onClick={()=>setPrecise(old=>!old)}>{t('دقيقة أخرى','Different minute')}</Button>{precise&&<TextField label={t('الوقت الدقيق (HH:mm)','Exact time (HH:mm)')} value={exact} onChange={raw=>{setExact(raw);if(validMinute(raw)&&value.slice(0,10))onChange(value.slice(0,10)+'T'+raw);}} dir="ltr" disabled={disabled} hint={t('من 00:00 إلى 23:59. اختر اليوم أولاً.','00:00 to 23:59. Choose the day first.')} validate={raw=>validMinute(raw)?undefined:t('اكتب ساعة ودقيقة مثل 09:17.','Write an hour and minute, such as 09:17.')}/>}</div>;
}
