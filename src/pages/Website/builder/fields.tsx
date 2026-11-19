/**
 * The builder's form for one block, drawn from its description in src/lib/site/blocks.ts:
 * every kind of field has one editor here, so a new block needs only its description.
 * Arabic and English sit side by side; an English text left empty is flagged, because
 * English pages never show Arabic in its place.
 */
import { useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Bold, ChevronDown, Heading, ImagePlus, Link2, List, Plus, Trash2, X } from 'lucide-react';
import {
  BUTTON_STYLES, ICONS, SECTION_ALIASES, SYSTEM_PAGES, cleanProps, type Bi, type Button as SiteButton, type Field, type LinkRef, type MediaKind,
} from '@/lib/site/blocks';
import { inputClass } from '@/pages/Settings/Workspaces/ui';
import { minuteSlots } from '../parts';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { Overlay } from '@/components/ui/standard/Overlay';
import { TextField } from '@/components/ui/standard/Field';
import type { WebsiteApi } from '@/lib/website/client';
import { icon as siteIcon } from '../../../../api/_lib/site/icons';

export interface FieldContext {
  isAr: boolean;
  api: WebsiteApi;
  projects: Array<{ id: string; name: string }>;
  pages: Array<{ id: string; name: string }>;
  posts: Array<{ id: string; name: string }>;
  /** Opens the media library; resolves with the chosen file, or null. */
  pickMedia: (accept: MediaKind) => Promise<string | null>;
  disabled?: boolean;
}

const label = (isAr: boolean, b: Bi) => (isAr ? b.ar : b.en);
const tr = (isAr: boolean) => (ar: string, en: string) => (isAr ? ar : en);

/** P4: seven or fewer visible choices as buttons, a longer list as the search picker. A current value outside the list stays shown. */
export function Choose({ label: name, value, options, disabled, onChange }: { label: string; value: string; options: { value: string; label: string }[]; disabled?: boolean; onChange: (value: string) => void }) {
  const all = !value || options.some((o) => o.value === value) ? options : [...options, { value, label: value }];
  return all.length > 7
    ? <SearchPicker label={name} value={value} options={all} disabled={disabled} onChange={(v) => onChange(v)} />
    : <ChoiceButtons label={name} value={value} options={all.map((o) => ({ ...o, disabled }))} onChange={onChange} />;
}

function Row({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return <div className="grid gap-1.5">{title && <p className="text-base font-bold text-(--standard-earth)">{title}</p>}{children}{hint && <p className="text-sm text-(--standard-earth) leading-snug">{hint}</p>}</div>;
}

function BiEditor({ value, max, rich, onChange, isAr, disabled, label: fieldLabel }: { label?: string; value: Bi; max: number; rich?: boolean; onChange: (v: Bi) => void; isAr: boolean; disabled?: boolean }) {
  const t = tr(isAr);
  const refs = { ar: useRef<HTMLTextAreaElement | null>(null), en: useRef<HTMLTextAreaElement | null>(null) };
  // P3: the link address is asked in the standard labelled dialog; the text selection stays in the box.
  const [linkAsk, setLinkAsk] = useState<string | null>(null);
  const [linkUrl, setLinkUrl] = useState('');
  const wrap = (lang: 'ar' | 'en', before: string, after = '', line = false) => {
    const el = refs[lang].current;
    if (!el) return;
    const s = el.selectionStart, e = el.selectionEnd, text = value[lang];
    const picked = text.slice(s, e) || (line ? '' : t('نص', 'text'));
    const next = line ? `${text.slice(0, s)}${s > 0 && text[s - 1] !== '\n' ? '\n' : ''}${before}${picked}${text.slice(e)}` : `${text.slice(0, s)}${before}${picked}${after}${text.slice(e)}`;
    onChange({ ...value, [lang]: next.slice(0, max) });
    requestAnimationFrame(() => el.focus());
  };
  const one = (lang: 'ar' | 'en') => {
    const missing = lang === 'en' && !value.en.trim() && !!value.ar.trim();
    return (
      <div className="grid gap-1">
        <div className="flex items-center justify-between gap-2 text-sm text-(--standard-earth)">
          <span className="font-bold">{lang === 'ar' ? 'العربية' : 'English'}</span>
          <span>{value[lang].length}/{max}</span>
        </div>
        {rich && !disabled && <div className="flex gap-1">
          <button type="button" title={t('عريض', 'Bold')} className="p-1 min-h-11 min-w-11 sm:min-h-10 sm:min-w-10 inline-flex items-center justify-center rounded hover:bg-sand/30" onClick={() => wrap(lang, '**', '**')}><Bold size={14} /></button>
          <button type="button" title={t('عنوان', 'Heading')} className="p-1 min-h-11 min-w-11 sm:min-h-10 sm:min-w-10 inline-flex items-center justify-center rounded hover:bg-sand/30" onClick={() => wrap(lang, '## ', '', true)}><Heading size={14} /></button>
          <button type="button" title={t('نقطة', 'Bullet')} className="p-1 min-h-11 min-w-11 sm:min-h-10 sm:min-w-10 inline-flex items-center justify-center rounded hover:bg-sand/30" onClick={() => wrap(lang, '- ', '', true)}><List size={14} /></button>
          <button type="button" title={t('رابط', 'Link')} className="p-1 min-h-11 min-w-11 sm:min-h-10 sm:min-w-10 inline-flex items-center justify-center rounded hover:bg-sand/30" onClick={() => { setLinkUrl(''); setLinkAsk(lang); }}><Link2 size={14} /></button>
        </div>}
        <Overlay open={linkAsk === lang} onClose={() => setLinkAsk(null)} title={t('إضافة رابط', 'Add a link')}
          primary={{ label: t('إضافة الرابط', 'Add link'), disabledReason: linkUrl.trim() ? undefined : t('اكتب الرابط أولًا', 'Type the link first'), onClick: () => { const url = linkUrl; setLinkAsk(null); wrap(lang, '[', `](${url.trim()})`); } }}
          secondary={{ label: t('إلغاء', 'Cancel'), onClick: () => setLinkAsk(null) }}>
          <TextField label={t('الرابط (https:// أو /ar/…)', 'Link (https:// or /en/…)')} dir="ltr" value={linkUrl} onChange={(v) => setLinkUrl(v)} />
        </Overlay>
        {rich || max > 160
          ? <textarea aria-label={`${fieldLabel ?? (isAr ? 'النص' : 'Text')}: ${lang === 'ar' ? (isAr ? 'بالعربية' : 'Arabic') : (isAr ? 'بالإنجليزية' : 'English')}`} ref={refs[lang]} className={`${inputClass} ${missing ? 'border-brand-earth/30' : ''}`} dir={lang === 'ar' ? 'rtl' : 'ltr'} rows={rich ? 6 : 3} maxLength={max} value={value[lang]} disabled={disabled} onChange={(e) => onChange({ ...value, [lang]: e.target.value })} />
          : <input aria-label={`${fieldLabel ?? (isAr ? 'النص' : 'Text')}: ${lang === 'ar' ? (isAr ? 'بالعربية' : 'Arabic') : (isAr ? 'بالإنجليزية' : 'English')}`} className={`${inputClass} ${missing ? 'border-brand-earth/30' : ''}`} dir={lang === 'ar' ? 'rtl' : 'ltr'} maxLength={max} value={value[lang]} disabled={disabled} onChange={(e) => onChange({ ...value, [lang]: e.target.value })} />}
        {missing && <p className="text-sm text-brand-earth">{t('لا نص إنجليزي: لن يظهر في الصفحة الإنجليزية.', 'No English: it will not show on the English page.')}</p>}
      </div>
    );
  };
  return <div className="grid gap-2">{one('ar')}{one('en')}</div>;
}

export function LinkEditor({ value, onChange, ctx, allowNone }: { value: LinkRef | null; onChange: (v: LinkRef | null) => void; ctx: FieldContext; allowNone?: boolean }) {
  const t = tr(ctx.isAr);
  const kind = value?.type ?? '';
  const systemNames: Record<string, string> = {
    home: t('الرئيسية', 'Home'), projects: t('كل المشاريع', 'All projects'), news: t('الأخبار', 'News'), about: t('من نحن', 'About'), contact: t('تواصل معنا', 'Contact'),
    privacy: t('الخصوصية', 'Privacy'), terms: t('الشروط', 'Terms'), favorites: t('المفضلة', 'Saved homes'), owners: t('منطقة الملاك', 'Owners'), book: t('حجز زيارة', 'Book a visit'),
  };
  const sectionNames: Record<string, string> = { lead: t('نموذج الطلب في الصفحة', 'The page\'s request form'), form: t('النموذج', 'The form'), units: t('الوحدات', 'The units'), booking: t('حجز الزيارة', 'Visit booking'), plan: t('المخطط', 'The plan') };
  const pick = (type: string) => {
    switch (type) {
      case '': onChange(null); break;
      case 'system': onChange({ type: 'system', page: 'home' }); break;
      case 'page': onChange(ctx.pages[0] ? { type: 'page', id: ctx.pages[0].id } : null); break;
      case 'project': onChange(ctx.projects[0] ? { type: 'project', id: ctx.projects[0].id } : null); break;
      case 'post': onChange(ctx.posts[0] ? { type: 'post', id: ctx.posts[0].id } : null); break;
      case 'url': onChange({ type: 'url', url: 'https://' }); break;
      case 'section': onChange({ type: 'section', id: 'lead' }); break;
      default: onChange({ type: type as 'whatsapp' | 'phone' | 'email' });
    }
  };
  return (
    <div className="grid grid-cols-2 gap-2">
      {/* P4: up to ten kinds of destination, so the standard search picker with its own label. */}
      <SearchPicker label={t('الرابط إلى', 'Link to')} value={kind} disabled={ctx.disabled} onChange={(v) => pick(v)} options={[
        ...(allowNone ? [{ value: '', label: t('بدون', 'None') }] : []),
        { value: 'system', label: t('صفحة في الموقع', 'A site page') },
        ...(ctx.pages.length > 0 ? [{ value: 'page', label: t('صفحة من صفحاتكم', 'One of your pages') }] : []),
        ...(ctx.projects.length > 0 ? [{ value: 'project', label: t('مشروع', 'A project') }] : []),
        ...(ctx.posts.length > 0 ? [{ value: 'post', label: t('خبر', 'A news article') }] : []),
        { value: 'section', label: t('قسم في الصفحة نفسها', 'A section on this page') },
        { value: 'whatsapp', label: t('واتساب الشركة', 'Company WhatsApp') },
        { value: 'phone', label: t('اتصال بالشركة', 'Call the company') },
        { value: 'email', label: t('بريد الشركة', 'Company email') },
        { value: 'url', label: t('رابط خارجي', 'Another website') },
      ]} />
      {value?.type === 'system' && <Choose label={t('الصفحة', 'Page')} value={value.page} disabled={ctx.disabled} onChange={(v) => onChange({ type: 'system', page: v as typeof SYSTEM_PAGES[number] })}
        options={SYSTEM_PAGES.map((p) => ({ value: p, label: systemNames[p] ?? p }))} />}
      {(value?.type === 'page' || value?.type === 'project' || value?.type === 'post') && <SearchPicker label={t('الوجهة', 'Destination')} value={value.id} disabled={ctx.disabled}
        onChange={(v) => onChange({ type: value.type, id: v } as LinkRef)}
        options={(value.type === 'page' ? ctx.pages : value.type === 'project' ? ctx.projects : ctx.posts).map((x) => ({ value: x.id, label: x.name }))} />}
      {value?.type === 'section' && <Choose label={t('القسم', 'Section')} value={value.id} disabled={ctx.disabled} onChange={(v) => onChange({ type: 'section', id: v })}
        options={SECTION_ALIASES.map((s) => ({ value: s, label: sectionNames[s] ?? s }))} />}
      {value?.type === 'url' && <input className={inputClass} dir="ltr" value={value.url} disabled={ctx.disabled} onChange={(e) => onChange({ type: 'url', url: e.target.value.trim() })} />}
    </div>
  );
}

function MediaThumb({ path, ctx, accept, onChange }: { path: string; ctx: FieldContext; accept: MediaKind; onChange: (v: string) => void }) {
  const t = tr(ctx.isAr);
  const url = ctx.api.mediaUrl(path);
  return (
    <div className="flex items-center gap-2">
      <div className="w-24 aspect-[4/3] rounded-lg border border-sand bg-sand/10 overflow-hidden flex items-center justify-center text-sm text-(--standard-earth) shrink-0">
        {url && accept === 'image' ? <img src={url.replace(/\.webp$/, '-sm.webp')} onError={(e) => { (e.currentTarget as HTMLImageElement).src = url; }} alt="" className="w-full h-full object-cover" /> : url ? (accept === 'doc' ? 'PDF' : 'MP4') : t('لا يوجد', 'None')}
      </div>
      {!ctx.disabled && <div className="flex flex-wrap gap-1.5">
        <button type="button" className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-base font-bold bg-white border border-sand" onClick={async () => { const p = await ctx.pickMedia(accept); if (p) onChange(p); }}>
          <ImagePlus size={14} />{path ? t('تغيير', 'Change') : t('اختيار', 'Choose')}</button>
        {path && <button type="button" className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-base font-bold bg-white border border-brand-earth/30 text-brand-earth" onClick={() => onChange('')}><X size={14} />{t('إزالة', 'Remove')}</button>}
      </div>}
    </div>
  );
}

function move<T>(list: T[], i: number, d: number): T[] {
  const j = i + d;
  if (j < 0 || j >= list.length) return list;
  const next = list.slice();
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next;
}

function ItemsEditor({ field, value, onChange, ctx }: { field: Extract<Field, { k: 'items' }>; value: Array<Record<string, unknown>>; onChange: (v: Array<Record<string, unknown>>) => void; ctx: FieldContext }) {
  const t = tr(ctx.isAr);
  const [open, setOpen] = useState<number | null>(value.length ? 0 : null);
  const summary = (item: Record<string, unknown>, i: number) => {
    const v = item[field.title];
    const text = v && typeof v === 'object' ? label(ctx.isAr, v as Bi) || (v as Bi).ar || (v as Bi).en : typeof v === 'string' ? v : '';
    return text || `${label(ctx.isAr, field.label)} ${i + 1}`;
  };
  return (
    <div className="grid gap-2">
      {value.map((item, i) => (
        <div key={i} className="border border-sand rounded-xl bg-white">
          <div className="flex items-center gap-1 px-2 py-1.5">
            <button type="button" className="flex-1 min-w-0 flex items-center gap-1 text-start text-base font-bold truncate" onClick={() => setOpen(open === i ? null : i)}>
              <ChevronDown size={14} className={`shrink-0 transition ${open === i ? '' : '-rotate-90'}`} /><span className="truncate">{summary(item, i)}</span></button>
            {!ctx.disabled && <>
              <button type="button" className="p-1 min-h-11 min-w-11 sm:min-h-10 sm:min-w-10 inline-flex items-center justify-center rounded hover:bg-sand/30" aria-label={t('أعلى', 'Up')} onClick={() => onChange(move(value, i, -1))}><ArrowUp size={14} /></button>
              <button type="button" className="p-1 min-h-11 min-w-11 sm:min-h-10 sm:min-w-10 inline-flex items-center justify-center rounded hover:bg-sand/30" aria-label={t('أسفل', 'Down')} onClick={() => onChange(move(value, i, 1))}><ArrowDown size={14} /></button>
              <button type="button" className="p-1 min-h-11 min-w-11 sm:min-h-10 sm:min-w-10 inline-flex items-center justify-center rounded hover:bg-brand-cream text-brand-earth" aria-label={t('حذف', 'Delete')} onClick={() => onChange(value.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
            </>}
          </div>
          {open === i && <div className="grid gap-3 p-3 border-t border-sand/60">
            {Object.entries(field.fields).map(([key, f]) => (
              <FieldEditor key={key} field={f} value={item[key]} ctx={ctx} onChange={(v) => onChange(value.map((x, j) => (j === i ? { ...x, [key]: v } : x)))} />
            ))}
          </div>}
        </div>
      ))}
      {!ctx.disabled && value.length < field.max && <button type="button" className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-base font-bold border border-dashed border-sand hover:bg-sand/20"
        onClick={() => { onChange([...value, cleanProps(field.fields, {})]); setOpen(value.length); }}><Plus size={15} />{t('إضافة', 'Add')}</button>}
    </div>
  );
}

function ButtonsEditor({ value, onChange, max, ctx }: { value: SiteButton[]; onChange: (v: SiteButton[]) => void; max: number; ctx: FieldContext }) {
  const t = tr(ctx.isAr);
  const styles: Record<string, string> = { primary: t('أساسي', 'Main'), secondary: t('ثانوي', 'Outline'), light: t('فاتح', 'Light'), whatsapp: t('واتساب', 'WhatsApp') };
  return (
    <div className="grid gap-2">
      {value.map((b, i) => (
        <div key={i} className="grid gap-2 border border-sand rounded-xl p-2.5 bg-white">
          <BiEditor label={ctx.isAr ? `نص الزر ${i + 1}` : `Button ${i + 1} text`} value={b.label} max={60} isAr={ctx.isAr} disabled={ctx.disabled} onChange={(l) => onChange(value.map((x, j) => (j === i ? { ...x, label: l } : x)))} />
          <LinkEditor value={b.link} ctx={ctx} onChange={(l) => l && onChange(value.map((x, j) => (j === i ? { ...x, link: l } : x)))} />
          <div className="flex items-center gap-2">
            <Choose label={t('شكل الزر', 'Button look')} value={b.style} disabled={ctx.disabled} onChange={(v) => onChange(value.map((x, j) => (j === i ? { ...x, style: v as SiteButton['style'] } : x)))}
              options={BUTTON_STYLES.map((s) => ({ value: s, label: styles[s] ?? s }))} />
            {!ctx.disabled && <button type="button" className="p-2 min-h-11 min-w-11 sm:min-h-10 sm:min-w-10 inline-flex items-center justify-center rounded-lg border border-brand-earth/30 text-brand-earth" aria-label={t('حذف', 'Delete')} onClick={() => onChange(value.filter((_, j) => j !== i))}><Trash2 size={14} /></button>}
          </div>
        </div>
      ))}
      {!ctx.disabled && value.length < max && <button type="button" className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-base font-bold border border-dashed border-sand hover:bg-sand/20"
        onClick={() => onChange([...value, { label: { ar: 'تواصل معنا', en: 'Contact us' }, link: { type: 'system', page: 'contact' }, style: 'primary' }])}><Plus size={15} />{t('زر', 'Button')}</button>}
    </div>
  );
}

/** The site's own line icons, drawn exactly as the site draws them. */
const iconSvg = (name: string) => ({ __html: siteIcon(name as Parameters<typeof siteIcon>[0], 18) });

export function FieldEditor({ field, value, onChange, ctx }: { field: Field; value: unknown; onChange: (v: unknown) => void; ctx: FieldContext }) {
  const { isAr } = ctx;
  const t = tr(isAr);
  const title = label(isAr, field.label);
  const hint = 'hint' in field && field.hint ? label(isAr, field.hint) : undefined;
  switch (field.k) {
    case 'bi': return <Row title={title} hint={hint}><BiEditor label={title} value={(value as Bi) ?? { ar: '', en: '' }} max={field.max} rich={field.rich} isAr={isAr} disabled={ctx.disabled} onChange={onChange} /></Row>;
    case 'text': return <Row title={title} hint={hint}><input aria-label={title} className={inputClass} dir={field.dir} maxLength={field.max} value={String(value ?? '')} disabled={ctx.disabled} onChange={(e) => onChange(e.target.value)} /></Row>;
    case 'num': return <Row title={title} hint={hint}><input aria-label={title} className={inputClass} type="number" dir="ltr" min={field.min} max={field.max} step={field.step ?? 1} value={value === undefined ? '' : String(value)} disabled={ctx.disabled}
      onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))} /></Row>;
    case 'bool': return <label className="flex items-center gap-2 text-base font-bold cursor-pointer"><input type="checkbox" className="w-4 h-4 accent-copper" checked={value === true} disabled={ctx.disabled} onChange={(e) => onChange(e.target.checked)} />{title}</label>;
    case 'enum':
      return <Row title={field.values.length <= 4 ? title : ''} hint={hint}>{field.values.length <= 4
        ? <div className="flex flex-wrap gap-1.5">{field.values.map((v) => <button key={v} type="button" disabled={ctx.disabled} onClick={() => onChange(v)}
            className={`px-3 py-1.5 rounded-lg text-sm font-bold border ${value === v ? 'bg-copper text-white border-copper' : 'bg-white border-sand text-charcoal'}`}>{label(isAr, field.names[v] ?? { ar: v, en: v })}</button>)}</div>
        : <Choose label={title} value={String(value ?? field.values[0])} disabled={ctx.disabled} onChange={(v) => onChange(v)}
          options={field.values.map((v) => ({ value: v, label: label(isAr, field.names[v] ?? { ar: v, en: v }) }))} />}</Row>;
    case 'multi': {
      const list = Array.isArray(value) ? (value as string[]) : [];
      return <Row title={title} hint={hint}><div className="flex flex-wrap gap-1.5">{field.values.map((v) => {
        const on = list.includes(v);
        return <button key={v} type="button" disabled={ctx.disabled} onClick={() => onChange(on ? list.filter((x) => x !== v) : [...list, v])}
          className={`px-2.5 py-1.5 rounded-lg text-sm font-bold border ${on ? 'bg-copper text-white border-copper' : 'bg-white border-sand text-charcoal'}`}>{label(isAr, field.names[v] ?? { ar: v, en: v })}</button>;
      })}</div></Row>;
    }
    case 'media': return <Row title={title} hint={hint}><MediaThumb path={String(value ?? '')} accept={field.accept} ctx={ctx} onChange={onChange} /></Row>;
    case 'medias': {
      const list = Array.isArray(value) ? (value as string[]) : [];
      return <Row title={`${title} (${list.length}/${field.max})`} hint={hint}><div className="grid grid-cols-3 gap-2">
        {list.map((p, i) => <div key={p} className="relative group aspect-[4/3] rounded-lg overflow-hidden border border-sand bg-sand/10">
          <img src={(ctx.api.mediaUrl(p) ?? '').replace(/\.webp$/, '-sm.webp')} alt="" className="w-full h-full object-cover" />
          {!ctx.disabled && <div className="absolute inset-x-0 bottom-0 flex justify-between bg-black/45 text-white opacity-0 group-hover:opacity-100 transition">
            <button type="button" className="p-1 min-h-11 min-w-11 sm:min-h-10 sm:min-w-10 inline-flex items-center justify-center" aria-label={t('قبل', 'Earlier')} onClick={() => onChange(move(list, i, -1))}><ArrowUp size={13} className="rotate-[-90deg] rtl:rotate-90" /></button>
            <button type="button" className="p-1 min-h-11 min-w-11 sm:min-h-10 sm:min-w-10 inline-flex items-center justify-center" aria-label={t('حذف', 'Delete')} onClick={() => onChange(list.filter((_, j) => j !== i))}><Trash2 size={13} /></button>
            <button type="button" className="p-1 min-h-11 min-w-11 sm:min-h-10 sm:min-w-10 inline-flex items-center justify-center" aria-label={t('بعد', 'Later')} onClick={() => onChange(move(list, i, 1))}><ArrowUp size={13} className="rotate-90 rtl:-rotate-90" /></button>
          </div>}
        </div>)}
        {!ctx.disabled && list.length < field.max && <button type="button" className="aspect-[4/3] rounded-lg border border-dashed border-sand flex items-center justify-center text-(--standard-earth) hover:bg-sand/20"
          onClick={async () => { const p = await ctx.pickMedia('image'); if (p && !list.includes(p)) onChange([...list, p]); }} aria-label={t('إضافة صورة', 'Add a photo')}><Plus size={18} /></button>}
      </div></Row>;
    }
    case 'link': return <Row title={title} hint={hint}><LinkEditor value={(value as LinkRef) ?? null} ctx={ctx} allowNone onChange={onChange} /></Row>;
    case 'buttons': return <Row title={title}><ButtonsEditor value={Array.isArray(value) ? (value as SiteButton[]) : []} max={field.max} ctx={ctx} onChange={onChange} /></Row>;
    case 'project': return <Row title="" hint={hint}><SearchPicker label={title} value={String(value ?? '')} disabled={ctx.disabled} onChange={(v) => onChange(v)}
      options={[{ value: '', label: t('بدون', 'None') }, ...ctx.projects.map((p) => ({ value: p.id, label: p.name }))]} /></Row>;
    case 'projects': {
      const list = Array.isArray(value) ? (value as string[]) : [];
      return <Row title={title} hint={hint}><div className="flex flex-wrap gap-1.5">{ctx.projects.map((p) => {
        const on = list.includes(p.id);
        return <button key={p.id} type="button" disabled={ctx.disabled} onClick={() => onChange(on ? list.filter((x) => x !== p.id) : [...list, p.id])}
          className={`px-2.5 py-1.5 rounded-lg text-sm font-bold border ${on ? 'bg-copper text-white border-copper' : 'bg-white border-sand'}`}>{p.name}</button>;
      })}</div></Row>;
    }
    case 'url': return <Row title={title} hint={hint}><input aria-label={title} className={inputClass} dir="ltr" placeholder="https://" value={String(value ?? '')} disabled={ctx.disabled} onChange={(e) => onChange(e.target.value.trim())} /></Row>;
    // B6: the standard pickers (Latin digits, Riyadh time, any minute); stored values keep their old shape.
    case 'date': return <Row title="" hint={hint}>{field.time
      ? <DateTimePicker label={title} allowPast clearable optional from="00:00" to="23:59" disabled={ctx.disabled}
          slots={minuteSlots(typeof value === 'string' && value ? new Date(new Date(value).getTime() + 3 * 3600_000).toISOString().slice(11, 16) : '')}
          value={typeof value === 'string' && value ? new Date(new Date(value).getTime() + 3 * 3600_000).toISOString().slice(0, 16) : ''}
          onChange={(v) => onChange(v ? new Date(`${v}:00+03:00`).toISOString() : '')} />
      : <DatePicker label={title} allowPast disabled={ctx.disabled}
          value={String(value ?? '').length === 7 ? `${value}-01` : String(value ?? '')} onChange={(v) => onChange(v)} />}</Row>;
    case 'icon': return <Row title={title}><div className="grid grid-cols-[repeat(auto-fill,minmax(44px,1fr))] gap-1">{ICONS.map((i) => <button key={i} type="button" title={i} disabled={ctx.disabled} onClick={() => onChange(i)}
      className={`h-8 rounded-lg border flex items-center justify-center ${value === i ? 'bg-copper/15 border-copper text-(--standard-earth)' : 'bg-white border-sand text-charcoal'}`}><span dangerouslySetInnerHTML={iconSvg(i)} /></button>)}</div></Row>;
    case 'strings': {
      const list = Array.isArray(value) ? (value as string[]) : [];
      return <Row title={title} hint={hint}><input aria-label={title} className={inputClass} value={list.join('، ')} disabled={ctx.disabled}
        onChange={(e) => onChange(e.target.value.split(/[,،]/).map((x) => x.trim()).filter(Boolean).slice(0, field.max))} placeholder={t('افصل بفاصلة', 'Separate with commas')} /></Row>;
    }
    case 'items': return <Row title={title}><ItemsEditor field={field} value={Array.isArray(value) ? (value as Array<Record<string, unknown>>) : []} ctx={ctx} onChange={onChange} /></Row>;
  }
}
