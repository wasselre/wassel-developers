/**
 * A date of birth picked as year, then month, then day (owner feedback 6 Dec 2026: "today / yesterday" and a strip of
 * the last seven days make no sense for a birth date). One box; the list opens under it like every picker (P4.3).
 */
import {useRef,useState} from 'react';
import {CalendarDays,ChevronLeft,ChevronRight} from 'lucide-react';
import {Button} from '@/components/ui/standard/Button';
import {PickerPanel,PickerTrigger} from '@/components/ui/standard/PickerPanel';
import {usePmText} from './standardPm';
import './PmBirthDate.css';

const MONTHS:[string,string][]=[['يناير','January'],['فبراير','February'],['مارس','March'],['أبريل','April'],['مايو','May'],['يونيو','June'],['يوليو','July'],['أغسطس','August'],['سبتمبر','September'],['أكتوبر','October'],['نوفمبر','November'],['ديسمبر','December']];
const pad=(n:number)=>String(n).padStart(2,'0');

export function PmBirthDate({label,value,onChange,max}:{label:string;value:string;onChange:(value:string)=>void;max:string}){
 const {t,isAr}=usePmText(),containerRef=useRef<HTMLDivElement>(null),[open,setOpen]=useState(false);
 const [y0,m0,d0]=value?value.split('-').map(Number):[0,0,0];
 const [year,setYear]=useState(y0||0),[month,setMonth]=useState(m0||0);
 // One step at a time (owner feedback 6 Dec 2026): years, then months in their place, then days.
 const step:'year'|'month'|'day'=!year?'year':!month?'month':'day',Back=isAr?ChevronRight:ChevronLeft;
 const top=Number(max.slice(0,4)),years=Array.from({length:100},(_,i)=>top-i);
 const days=year&&month?new Date(Date.UTC(year,month,0)).getUTCDate():0;
 const shown=value?`${d0} ${MONTHS[(m0||1)-1]![isAr?0:1]} ${y0}`:'';
 const pickDay=(day:number)=>{const next=`${year}-${pad(month)}-${pad(day)}`;if(next<=max){onChange(next);setOpen(false);}};
 return <div ref={containerRef} className="standard-picker pm-birth">
  <PickerTrigger label={label} value={shown} placeholder={t('السنة ← الشهر ← اليوم','Year → month → day')} open={open} icon={<CalendarDays/>}
   onClick={()=>{setYear(0);setMonth(0);setOpen(!open);}} onClear={value?()=>onChange(''):undefined} clearLabel={t('مسح التاريخ','Clear the date')}/>
  <PickerPanel open={open} onClose={()=>setOpen(false)} title={label} containerRef={containerRef} className="pm-birth__panel">
   <div className="pm-birth__body">
    {step!=='year'&&<div className="pm-birth__crumbs"><Button tone="quiet" icon={<Back/>} onClick={()=>{if(step==='day')setMonth(0);else setYear(0);}}>{step==='day'?t('تغيير الشهر','Change the month'):t('تغيير السنة','Change the year')}</Button>
     <span className="pm-birth__picked"><bdi>{step==='day'?MONTHS[month-1]![isAr?0:1]+' '+year:String(year)}</bdi></span></div>}
    {step==='year'&&<><p className="pm-birth__step">{t('السنة','Year')}</p>
     <div className="pm-birth__years" role="listbox" aria-label={t('السنة','Year')}>
      {years.map(y=><button key={y} type="button" role="option" aria-selected={y===y0} className="pm-birth__choice" onClick={()=>{setYear(y);setMonth(0);}}>{y}</button>)}
     </div></>}
    {step==='month'&&<><p className="pm-birth__step">{t('الشهر','Month')}</p>
     <div className="pm-birth__months" role="listbox" aria-label={t('الشهر','Month')}>
      {MONTHS.map((m,i)=><button key={i} type="button" role="option" aria-selected={year===y0&&i+1===m0} disabled={`${year}-${pad(i+1)}`>max.slice(0,7)} className="pm-birth__choice" onClick={()=>setMonth(i+1)}>{m[isAr?0:1]}</button>)}
     </div></>}
    {step==='day'&&<><p className="pm-birth__step">{t('اليوم','Day')}</p>
     <div className="pm-birth__days" role="listbox" aria-label={t('اليوم','Day')}>
      {Array.from({length:days},(_,i)=>i+1).map(d=><button key={d} type="button" role="option" aria-selected={value===`${year}-${pad(month)}-${pad(d)}`} disabled={`${year}-${pad(month)}-${pad(d)}`>max} className="pm-birth__choice" onClick={()=>pickDay(d)}>{d}</button>)}
     </div></>}
   </div>
  </PickerPanel>
 </div>;
}
