/** Where a payment will go, before saving or verifying it (change 11). Display only; see paymentPreview.ts. */
import type {Row} from '@/lib/propertyManagement/api';
import {DUE_KIND,word} from '@/lib/propertyManagement/labels';
import {useHas} from '@/lib/access/useAccess';
import {Num} from '@/components/ui/standard/Num';
import {StatusChip} from '@/components/ui/standard/Chips';
import {money} from '@/components/ui/standard/format';
import {riyadhToday} from '../parts';
import {pmDay,usePmText} from '../standardPm';
import {previewPayment} from './paymentPreview';
import './money.css';

/** `exclude` is the receipt being verified, so it is not counted among the other payments waiting. */
export function PaymentPreviewCard({data,amount,exclude}:{data:Row;amount:unknown;exclude?:string}){
 const {t,isAr,language}=usePmText(),allowed=useHas('property','pm.rent.payment_preview');
 if(!allowed)return null;
 const preview=previewPayment((data.dues??[]) as Row[],amount,riyadhToday()),waiting=((data.receipts??[]) as Row[]).filter(row=>row.status==='pending'&&row.id!==exclude),waitingTotal=waiting.reduce((sum,row)=>sum+(Number(row.amount)||0),0);
 return <section className="pm-money__preview" aria-live="polite" aria-label={t('أين ستذهب الدفعة','Where the payment will go')}>
  <h3>{t('أين ستذهب الدفعة','Where the payment will go')}</h3>
  {!preview?<p className="pm-standard__note">{t('اكتب المبلغ لترى الاستحقاقات التي سيسددها.','Write the amount to see which dues it will pay.')}</p>:<>
   {preview.lines.length===0&&<p className="pm-standard__note">{t('لا استحقاقات مفتوحة؛ يصبح المبلغ كله رصيداً دائناً للمستأجر.','No open dues; the whole amount becomes tenant credit.')}</p>}
   {preview.lines.map(line=><div key={line.due_id} className="pm-money__preview-row"><span>{word(DUE_KIND,line.kind,isAr)} · {pmDay(line.due_on,language)}</span><span><Num>{money(line.take,language)}</Num> {line.full?<StatusChip tone="success">{t('مسدد بالكامل','Paid in full')}</StatusChip>:<StatusChip tone="sand">{t('جزئي','Partial')} · <Num>{money(line.take,language)}</Num> {t('من','of')} <Num>{money(line.leftBefore,language)}</Num></StatusChip>}</span></div>)}
   <div className="pm-money__preview-row"><strong>{t('المتأخر بعد التحقق','Late after verification')}</strong><Num>{money(preview.lateAfter,language)}</Num></div>
   <div className="pm-money__preview-row"><strong>{t('الرصيد الدائن بعده','Credit after it')}</strong><Num>{money(preview.credit,language)}</Num></div>
  </>}
  <p className="pm-standard__note">{t('يُطبق على أقدم استحقاق أولاً كما يحدث اليوم عند التحقق. هذا عرض فقط؛ التوزيع الفعلي يتم عند التحقق.','Applied to the oldest due first, as happens today on verification. Display only; the real split is made on verification.')}</p>
  {waiting.length>0&&<p className="pm-standard__note">{t('توجد دفعات أخرى بانتظار التحقق','Other payments are awaiting verification')} (<Num>{money(waitingTotal,language)}</Num>). {t('إن تحقق منها أحد قبل هذه تغيّر التوزيع.','If one is verified before this one, the split changes.')}</p>}
 </section>;
}
