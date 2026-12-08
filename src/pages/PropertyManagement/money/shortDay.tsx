import {pmDay} from '../standardPm';

/** A day as «18 نوف» / "18 Nov" on one line, the full day in its title (P13.S5.7; Collections and lease collections). */
export function shortDay(value:unknown,language:'ar'|'en',isAr:boolean){
 const full=pmDay(value,language),day=String(value??'').slice(0,10);let short=full.replace(/^\S+\s/,'');
 if(/^\d{4}-\d{2}-\d{2}$/.test(day))short=new Intl.DateTimeFormat(isAr?'ar-SA-u-ca-gregory-nu-latn':'en-GB',{day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(day+'T00:00:00Z'));
 return <span className="pm-money__inline" title={full}>{short}</span>;
}

/** Free text on one line ending in «…», the whole text in its title (P13.S5.7). */
export function clipText(value:unknown){const text=String(value??'').trim();return text?<span className="pm-money__clip" title={text}>{text}</span>:'—';}
