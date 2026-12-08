import {pmDay} from '../standardPm';

/** A day as «18 نوف» / "18 Nov" on one line, the full day in its title (P13.S5.7; Collections and lease collections). */
export function shortDay(value:unknown,language:'ar'|'en',isAr:boolean){
 return <span className="pm-money__inline" title={pmDay(value,language)}>{shortDayText(value,language,isAr)}</span>;
}

/** The same short day as plain text («18 نوف» / "18 Nov"), for a sentence on a phone card (RV-QC18-1). */
export function shortDayText(value:unknown,language:'ar'|'en',isAr:boolean){
 const full=pmDay(value,language),day=String(value??'').slice(0,10);
 return /^\d{4}-\d{2}-\d{2}$/.test(day)?new Intl.DateTimeFormat(isAr?'ar-SA-u-ca-gregory-nu-latn':'en-GB',{day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(day+'T00:00:00Z')):full.replace(/^\S+\s/,'');
}

/** Free text on one line ending in «…», the whole text in its title (P13.S5.7). */
export function clipText(value:unknown){const text=String(value??'').trim();return text?<span className="pm-money__clip" title={text}>{text}</span>:'—';}
