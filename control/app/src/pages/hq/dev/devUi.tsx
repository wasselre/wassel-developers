// Shared pieces of the development space: wording in both languages, status chips, file links and pickers.
import { CheckCircle2, CircleDashed, FileUp, ImageOff } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { fileLinks, type DevScreen, type ProcessStage, type ProcessStatus, type SourceKind, type TicketStatus } from '../../../data/dev';
import type { HqSource } from '../../../data/hq';
import { useHqText } from '../../../hqI18n';
import { Busy, Chip, card, outlineButton, quietButton as quietButtonClass, refusalMessage } from '../ui';

export function useT() {
  const { language } = useHqText();
  return (ar: string, en: string) => (language === 'ar' ? ar : en);
}

export function useRefusal() {
  const { language } = useHqText();
  return (error: unknown) => refusalMessage(error, language);
}

export const statusWords: Record<ProcessStatus | 'unrated', [string, string]> = {
  unrated: ['لم تُقيَّم', 'Not rated'],
  not_usable: ['غير صالحة للاستخدام', 'Not usable'],
  works: ['تعمل', 'Works'],
  proven: ['مُثبتة', 'Proven'],
};

/** Where the work on a process stands (the method's steps), separate from how usable it is. */
export const stageWords: Record<ProcessStage, [string, string]> = {
  mapping: ['رسم العملية', 'Mapping the business'],
  app_mapping: ['مطابقة التطبيق', 'Mapping the app'],
  understanding: ['فهم الوضع الحالي', 'Understanding today'],
  designing: ['تصميم المطلوب', 'Designing the target'],
  building: ['قيد التطوير', 'Building'],
  testing: ['قيد الاختبار', 'Testing'],
  ready: ['جاهزة', 'Ready'],
};

export const statusMeaning: Record<ProcessStatus, [string, string]> = {
  not_usable: ['لا يمكن إنجاز العمل دون الخروج من وصل', 'The job cannot be finished without leaving Wassel'],
  works: ['ينجز محمد العمل كاملاً على شركة الاختبار بما فيه الاستثناءات الحقيقية ودون حلول التفافية', 'Muhammad does the whole job on the test company, real exceptions included, with no workarounds'],
  proven: ['أنجزه مكتب حقيقي في وصل لمدة شهر', 'A real office has done it in Wassel for a month'],
};

export const kindWords: Record<SourceKind, [string, string]> = {
  competitor: ['منافس', 'Competitor'],
  person: ['شخص قابلناه', 'Person met'],
  interview: ['مقابلة أو اجتماع', 'Interview or meeting'],
  report: ['تقرير كتبناه', 'Our report'],
  file: ['ملف', 'File'],
  link: ['رابط', 'Link'],
};

export const ticketWords: Record<TicketStatus, [string, string]> = {
  open: ['مفتوحة', 'Open'],
  building: ['قيد البناء', 'Being built'],
  checking: ['قيد التحقق', 'Being checked'],
  done: ['منجزة', 'Done'],
  dropped: ['مُلغاة', 'Dropped'],
};

export function StatusChip({ status }: { status: ProcessStatus | null }) {
  const T = useT();
  const words = statusWords[status ?? 'unrated'];
  return <Chip tone={status === 'proven' || status === 'works' ? 'success' : status === 'not_usable' ? 'danger' : 'neutral'}>{T(...words)}</Chip>;
}

export function ConfirmedChip({ confirmed }: { confirmed: boolean }) {
  const T = useT();
  return confirmed
    ? <Chip tone="success"><CheckCircle2 aria-hidden="true" size={16} />{T('أكّده مشغّل حقيقي', 'Confirmed by an operator')}</Chip>
    : <Chip><CircleDashed aria-hidden="true" size={16} />{T('غير مؤكد', 'Not confirmed')}</Chip>;
}

export function screenLabel(screen: Pick<DevScreen, 'labelAr' | 'labelEn' | 'key'>, language: 'ar' | 'en') {
  return (language === 'ar' ? screen.labelAr : screen.labelEn) || screen.key;
}

/** Short-lived links for stored files, refreshed when the set of paths changes. */
export function useFileLinks(source: HqSource, paths: (string | null | undefined)[]): Record<string, string> {
  const key = [...new Set(paths.filter(Boolean) as string[])].sort().join('|');
  const [links, setLinks] = useState<Record<string, string>>({});
  useEffect(() => {
    let current = true;
    if (!key) { setLinks({}); return () => { current = false; }; }
    void fileLinks(source, key.split('|')).then((next) => { if (current) setLinks(next); }).catch(() => { if (current) setLinks({}); });
    return () => { current = false; };
  }, [source, key]);
  return links;
}

/** A screen's current picture, or a plain placeholder saying there is none yet. */
export function ScreenPicture({ screen, link, size = 'small' }: { screen: DevScreen; link?: string; size?: 'small' | 'large' }) {
  const T = useT();
  const { language } = useHqText();
  const box = size === 'small' ? 'h-16 w-24' : 'aspect-[16/10] w-full';
  if (!screen.picture || !link) {
    return (
      <div className={`${box} flex flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-brand-earth/30 bg-brand-sand/40 px-1 text-center text-sm leading-5 text-brand-earth`}>
        <ImageOff aria-hidden="true" size={16} />
        {size === 'large' && <span>{T('لا توجد صورة بعد', 'No picture yet')}</span>}
      </div>
    );
  }
  return <img src={link} alt={screenLabel(screen, language)} loading="lazy" className={`${box} rounded-lg border border-brand-earth/20 bg-white object-cover object-top`} />;
}

/** A button that opens the file chooser. */
export function FileButton({ label, accept, busy, disabled, onFile }: { label: string; accept?: string; busy?: boolean; disabled?: boolean; onFile: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className={outlineButton} disabled={disabled || busy} onClick={() => input.current?.click()}>
        <Busy busy={Boolean(busy)}><FileUp aria-hidden="true" size={18} /></Busy>{label}
      </button>
      <input ref={input} type="file" accept={accept} className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) onFile(file);
      }} />
    </>
  );
}

export function Section({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className={`${card} p-4 sm:p-5`}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold leading-7">{title}</h2>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

/** Lines of a text area as a list (roles, exceptions): one per line, blanks dropped. */
export const toLines = (text: string) => text.split('\n').map((line) => line.trim()).filter(Boolean);

export const inputClass = 'block w-full rounded-xl border border-brand-earth/30 bg-white px-3 py-3 text-base text-brand-shade focus:outline-2 focus:outline-brand-earth';

export function Field({ label, hint, htmlFor, children }: { label: string; hint?: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <label htmlFor={htmlFor} className="block text-sm font-bold text-brand-earth">{label}</label>
      {children}
      {hint && <p className="text-sm leading-6 text-brand-earth">{hint}</p>}
    </div>
  );
}

/** A moment in Riyadh time (design rule B6.3): «اليوم · 4:30 م», «أمس · …», else «الاثنين 16 نوفمبر · 4:30 م». */
export function formatDate(value: string | null | undefined, language: 'ar' | 'en', now = new Date()) {
  if (!value) return '—';
  const at = new Date(value);
  const locale = language === 'ar' ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB';
  const day = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(d);
  const time = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Riyadh' }).format(at);
  const yesterday = new Date(now.getTime() - 86_400_000);
  if (day(at) === day(now)) return `${language === 'ar' ? 'اليوم' : 'Today'} · ${time}`;
  if (day(at) === day(yesterday)) return `${language === 'ar' ? 'أمس' : 'Yesterday'} · ${time}`;
  const date = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Riyadh',
    ...(at.getFullYear() !== now.getFullYear() ? { year: 'numeric' as const } : {}) }).format(at);
  return `${date} · ${time}`;
}

/** A line of facts (an email, a date, a size) with each part isolated, so mixed Arabic and Latin never scramble. */
export function Meta({ parts, className = 'text-sm text-brand-earth' }: { parts: (string | null | undefined | false)[]; className?: string }) {
  const shown = parts.filter((part): part is string => Boolean(part));
  return <p className={className}>{shown.map((part, index) => <span key={index}>{index > 0 && ' · '}<bdi>{part}</bdi></span>)}</p>;
}

/** A permanent action behind an inline "this cannot be undone" confirmation (design rule P3.2). */
export function ConfirmAction({ label, warning, confirmLabel, onConfirm, busy }: { label: ReactNode; warning: string; confirmLabel: string; onConfirm: () => void | Promise<void>; busy?: boolean }) {
  const T = useT();
  const [asking, setAsking] = useState(false);
  if (!asking) return <button type="button" className={quietButtonClass} disabled={busy} onClick={() => setAsking(true)}>{label}</button>;
  return (
    <div role="alert" className="w-full space-y-2 rounded-xl p-3" style={{ backgroundColor: '#F6DED8', color: '#8E2F22' }}>
      <p>{warning}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={`${quietButtonClass} border border-[#8E2F22] bg-white`} disabled={busy} onClick={async () => { await onConfirm(); setAsking(false); }}>{confirmLabel}</button>
        <button type="button" className={quietButtonClass} onClick={() => setAsking(false)}>{T('إلغاء', 'Cancel')}</button>
      </div>
    </div>
  );
}

/**
 * One choice from a list, without a browser dropdown (design rule P4): buttons up to seven options, a search box
 * with matching buttons above that. The chosen option stays shown.
 */
export function PickOne({ id, label, value, options, onChange, disabled, emptyLabel }: {
  id: string; label: string; value: string; options: { value: string; label: string; hint?: string }[];
  onChange: (value: string) => void; disabled?: boolean; emptyLabel?: string;
}) {
  const T = useT();
  const [query, setQuery] = useState('');
  const all = emptyLabel !== undefined ? [{ value: '', label: emptyLabel }, ...options] : options;
  const button = (option: { value: string; label: string; hint?: string }) => {
    const chosen = option.value === value;
    return (
      <button key={option.value || '-'} type="button" aria-pressed={chosen} disabled={disabled} onClick={() => onChange(option.value)}
        className={`min-h-11 rounded-xl border px-4 py-2 text-start text-base font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-earth disabled:cursor-not-allowed sm:min-h-10 ${chosen ? 'border-2 border-brand-copper bg-brand-sand text-brand-earth' : 'border-brand-earth/30 bg-white text-brand-earth'}`}>
        {option.label}{option.hint && <span className="block text-sm font-medium">{option.hint}</span>}
      </button>
    );
  };
  if (all.length <= 7) {
    return (
      <fieldset>
        <legend className="mb-2 text-sm font-bold text-brand-earth">{label}</legend>
        <div className="flex flex-wrap gap-2">{all.map(button)}</div>
      </fieldset>
    );
  }
  const words = query.trim().toLowerCase();
  const current = all.find((option) => option.value === value);
  const matches = all.filter((option) => option.value !== value && (!words || `${option.label} ${option.hint ?? ''}`.toLowerCase().includes(words))).slice(0, 8);
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-bold text-brand-earth">{label}</legend>
      {current && <p className="mb-2 text-base">{T('المختار:', 'Chosen:')} <strong>{current.label}</strong></p>}
      <label htmlFor={id} className="sr-only">{T(`ابحث في ${label}`, `Search ${label}`)}</label>
      <input id={id} type="search" className={inputClass} value={query} disabled={disabled} placeholder={T('اكتب للبحث', 'Type to search')} onChange={(event) => setQuery(event.target.value)} />
      <div className="mt-2 flex flex-wrap gap-2">{matches.map(button)}</div>
      {matches.length === 0 && <p className="mt-2 text-sm text-brand-earth">{T('لا نتائج', 'No matches')}</p>}
    </fieldset>
  );
}
