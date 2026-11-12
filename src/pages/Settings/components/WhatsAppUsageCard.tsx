import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { phoneText } from '@/lib/whatsappLineOrders/format';
import { LineButton, LineNotice, LinePanel, lineColors } from './WhatsAppLineControls';

interface UsageLine {
  line: string; label_ar?: string | null; label_en?: string | null; phone?: string | null; kind: 'wassel' | 'official'; proxy_gb: number | null;
  meta_marketing: number | null; meta_utility: number | null; meta_authentication: number | null; meta_service: number | null;
}
interface UsageMonth { month: string; lines: UsageLine[] }
export type LoadUsage = (month: string) => Promise<UsageMonth>;

const MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function firstOfMonth(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
}

const loadUsage: LoadUsage = async (month) => {
  if (!supabase) throw new Error('not configured');
  const { data, error } = await supabase.rpc('app_whatsapp_usage_month', { p_month: month });
  if (error) throw error;
  return data as UsageMonth;
};

const count = (value: number | null) => new Intl.NumberFormat('en-US').format(Number(value ?? 0));

/** This month's WhatsApp use, read only, for holders of whatsapp.usage.view. */
export default function WhatsAppUsageCard({ ar, includedGb, load = loadUsage, initial }: { ar: boolean; includedGb: number; load?: LoadUsage; initial?: UsageMonth }) {
  const [usage, setUsage] = useState<UsageMonth | null>(initial ?? null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const month = firstOfMonth();

  useEffect(() => {
    if (initial) return;
    let alive = true;
    setFailed(false);
    load(month).then((next) => { if (alive) setUsage(next); }, () => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [load, month, attempt, initial]);

  const monthIndex = Number(month.slice(5, 7)) - 1;
  const title = ar ? `الاستخدام في ${MONTHS_AR[monthIndex]}` : `Use in ${MONTHS_EN[monthIndex]}`;
  return <LinePanel title={title} hint={ar ? 'رسائل الخطوط الرسمية حسب نوعها، وبيانات الهاتف السحابي لخطوط وصل. للعرض فقط.' : 'Official-line messages by type, and cloud-phone data for Wassel lines. Read only.'}>
    {failed && <div className="space-y-3"><LineNotice tone="error" role="alert">{ar ? 'تعذّر تحميل الاستخدام. لم يتغيّر شيء.' : 'Use could not be loaded. Nothing changed.'}</LineNotice><LineButton onClick={() => setAttempt((n) => n + 1)}>{ar ? 'إعادة المحاولة' : 'Try again'}</LineButton></div>}
    {!failed && !usage && <div className="space-y-2" role="status" aria-label={ar ? 'جارٍ تحميل الاستخدام' : 'Loading use'}>{[0, 1].map((n) => <div key={n} className="h-12 rounded-xl animate-pulse" style={{ background: lineColors.sand }} />)}</div>}
    {!failed && usage && usage.lines.length === 0 && <p className="text-base" style={{ color: lineColors.earth }}>{ar ? 'لا استخدام مسجّل هذا الشهر بعد.' : 'No use recorded this month yet.'}</p>}
    {!failed && usage && usage.lines.length > 0 && <ul className="space-y-3">{usage.lines.map((line) => <li key={line.line} className="min-w-0 rounded-xl border p-3 text-base" style={{ borderColor: lineColors.border }}>
      <p className="font-bold break-words">{(ar ? line.label_ar : line.label_en) || line.label_ar || line.label_en || (ar ? 'خط واتساب' : 'WhatsApp line')}
        {line.phone && <bdi dir="ltr" className="ms-2 font-normal">{phoneText(line.phone)}</bdi>}</p>
      {line.kind === 'official'
        ? <p className="mt-1 leading-7">{ar
          ? <>تسويقية <bdi>{count(line.meta_marketing)}</bdi> · خدمية <bdi>{count(line.meta_utility)}</bdi> · تحقق <bdi>{count(line.meta_authentication)}</bdi> · ردود <bdi>{count(line.meta_service)}</bdi></>
          : <>Marketing {count(line.meta_marketing)} · Utility {count(line.meta_utility)} · Authentication {count(line.meta_authentication)} · Replies {count(line.meta_service)}</>}</p>
        : <p className="mt-1 leading-7">{ar
          ? <>بيانات الهاتف السحابي <bdi>{Number(line.proxy_gb ?? 0).toFixed(1)}</bdi> من <bdi>{includedGb}</bdi> جيجابايت مشمولة</>
          : <>Cloud-phone data {Number(line.proxy_gb ?? 0).toFixed(1)} of {includedGb} GB included</>}</p>}
    </li>)}</ul>}
  </LinePanel>;
}
