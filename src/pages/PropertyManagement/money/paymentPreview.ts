/**
 * Where a payment will go (change 11, docs/pm-daily-money.md). Display only: it mirrors app_private.pm_allocate's own
 * order when no split is chosen (open dues by due date, then opening, deposit, rent, VAT, other, then id; each takes
 * what is left of it; the rest becomes tenant credit). Nothing is saved; verification still makes the real split, so a
 * payment verified before this one, or dues changed meanwhile, can change it.
 */
import type {Row} from '@/lib/propertyManagement/api';

const KIND_RANK:Record<string,number>={opening:0,deposit:1,rent:2,vat:3};
const halalas=(value:unknown)=>{const n=Number(value);return Number.isFinite(n)?Math.round(n*100):0;};
export interface PreviewLine{due_id:string;kind:string;due_on:string;period_from:string|null;period_to:string|null;amount:number;take:number;leftBefore:number;full:boolean}
export interface PaymentPreview{lines:PreviewLine[];credit:number;lateAfter:number;openAfter:number}

/** The split `amount` would get against `dues` (the rent read's dues for one lease) on `today` (YYYY-MM-DD). */
export function previewPayment(dues:Row[],amount:unknown,today:string):PaymentPreview|null{
 let left=halalas(amount);if(left<=0)return null;
 const open=dues.filter(due=>!due.cancelled&&halalas(due.amount)>halalas(due.allocated)).sort((a,b)=>{
  const day=String(a.due_on).slice(0,10).localeCompare(String(b.due_on).slice(0,10));if(day)return day;
  const rank=(KIND_RANK[String(a.kind)]??4)-(KIND_RANK[String(b.kind)]??4);if(rank)return rank;
  const x=String(a.id).toLowerCase(),y=String(b.id).toLowerCase();return x<y?-1:x>y?1:0;
 });
 const lines:PreviewLine[]=[];let lateAfter=0,openAfter=0;
 for(const due of open){
  const before=halalas(due.amount)-halalas(due.allocated),take=Math.min(left,before);left-=take;
  if(take>0)lines.push({due_id:String(due.id),kind:String(due.kind),due_on:String(due.due_on).slice(0,10),period_from:(due.period_from as string|null)??null,period_to:(due.period_to as string|null)??null,amount:halalas(due.amount)/100,take:take/100,leftBefore:before/100,full:take===before});
  const after=before-take;openAfter+=after;if(String(due.due_on).slice(0,10)<today)lateAfter+=after;
 }
 return {lines,credit:left/100,lateAfter:lateAfter/100,openAfter:openAfter/100};
}
