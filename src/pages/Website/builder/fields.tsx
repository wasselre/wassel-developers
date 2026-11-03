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

function Row({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return <div className="grid gap-1.5"><p className="text-xs font-semibold text-charcoal/70">{title}</p>{children}{hint && <p className="text-[11px] text-charcoal/45 leading-snug">{hint}</p>}</div>;
}

function BiEditor({ value, max, rich, onChange, isAr, disabled }: { value: Bi; max: number; rich?: boolean; onChange: (v: Bi) => void; isAr: boolean; disabled?: boolean }) {
  const t = tr(isAr);
  const refs = { ar: useRef<HTMLTextAreaElement | null>(null), en: useRef<HTMLTextAreaElement | null>(null) };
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
        <div className="flex items-center justify-between gap-2 text-[11px] text-charcoal/45">
          <span className="font-semibold">{lang === 'ar' ? 'العربية' : 'English'}</span>
          <span>{value[lang].length}/{max}</span>
        </div>
        {rich && !disabled && <div className="flex gap-1">
          <button type="button" title={t('عريض', 'Bold')} className="p-1 rounded hover:bg-sand/30" onClick={() => wrap(lang, '**', '**')}><Bold size={14} /></button>
          <button type="button" title={t('عنوان', 'Heading')} className="p-1 rounded hover:bg-sand/30" onClick={() => wrap(lang, '## ', '', true)}><Heading size={14} /></button>
          <button type="button" title={t('نقطة', 'Bullet')} className="p-1 rounded hover:bg-sand/30" onClick={() => wrap(lang, '- ', '', true)}><List size={14} /></button>
          <button type="button" title={t('رابط', 'Link')} className="p-1 rounded hover:bg-sand/30" onClick={() => { const url = window.prompt(t('الرابط (https:// أو /ar/…)', 'Link (https:// or /en/…)')); if (url) wrap(lang, '[', `](${url.trim()})`); }}><Link2 size={14} /></button>
        </div>}
        {rich || max > 160
          ? <textarea ref={refs[lang]} className={`${inputClass} ${missing ? 'border-amber-300' : ''}`} dir={lang === 'ar' ? 'rtl' : 'ltr'} rows={rich ? 6 : 3} maxLength={max} value={value[lang]} disabled={disabled} onChange={(e) => onChange({ ...value, [lang]: e.target.value })} />
          : <input className={`${inputClass} ${missing ? 'border-amber-300' : ''}`} dir={lang === 'ar' ? 'rtl' : 'ltr'} maxLength={max} value={value[lang]} disabled={disabled} onChange={(e) => onChange({ ...value, [lang]: e.target.value })} />}
        {missing && <p className="text-[11px] text-amber-700">{t('لا نص إنجليزي: لن يظهر في الصفحة الإنجليزية.', 'No English: it will not show on the English page.')}</p>}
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
      <select className={inputClass} value={kind} disabled={ctx.disabled} onChange={(e) => pick(e.target.value)}>
        {allowNone && <option value="">{t('بدون', 'None')}</option>}
        <option value="system">{t('صفحة في الموقع', 'A site page')}</option>
        {ctx.pages.length > 0 && <option value="page">{t('صفحة من صفحاتكم', 'One of your pages')}</option>}
        {ctx.projects.length > 0 && <option value="project">{t('مشروع', 'A project')}</option>}
        {ctx.posts.length > 0 && <option value="post">{t('خبر', 'A news article')}</option>}
        <option value="section">{t('قسم في الصفحة نفسها', 'A section on this page')}</option>
        <option value="whatsapp">{t('واتساب الشركة', 'Company WhatsApp')}</option>
        <option value="phone">{t('اتصال بالشركة', 'Call the company')}</option>
        <option value="email">{t('بريد الشركة', 'Company email')}</option>
        <option value="url">{t('رابط خارجي', 'Another website')}</option>
      </select>
      {value?.type === 'system' && <select className={inputClass} value={value.page} disabled={ctx.disabled} onChange={(e) => onChange({ type: 'system', page: e.target.value as typeof SYSTEM_PAGES[number] })}>
        {SYSTEM_PAGES.map((p) => <option key={p} value={p}>{systemNames[p]}</option>)}</select>}
      {(value?.type === 'page' || value?.type === 'project' || value?.type === 'post') && <select className={inputClass} value={value.id} disabled={ctx.disabled}
        onChange={(e) => onChange({ type: value.type, id: e.target.value } as LinkRef)}>
        {(value.type === 'page' ? ctx.pages : value.type === 'project' ? ctx.projects : ctx.posts).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
      {value?.type === 'section' && <select className={inputClass} value={value.id} disabled={ctx.disabled} onChange={(e) => onChange({ type: 'section', id: e.target.value })}>
        {SECTION_ALIASES.map((s) => <option key={s} value={s}>{sectionNames[s]}</option>)}</select>}
      {value?.type === 'url' && <input className={inputClass} dir="ltr" value={value.url} disabled={ctx.disabled} onChange={(e) => onChange({ type: 'url', url: e.target.value.trim() })} />}
    </div>
  );
}

function MediaThumb({ path, ctx, accept, onChange }: { path: string; ctx: FieldContext; accept: MediaKind; onChange: (v: string) => void }) {
  const t = tr(ctx.isAr);
  const url = ctx.api.mediaUrl(path);
  return (
    <div className="flex items-center gap-2">
      <div className="w-24 aspect-[4/3] rounded-lg border border-sand bg-sand/10 overflow-hidden flex items-center justify-center text-[11px] text-charcoal/45 shrink-0">
        {url && accept === 'image' ? <img src={url.replace(/\.webp$/, '-sm.webp')} onError={(e) => { (e.currentTarget as HTMLImageElement).src = url; }} alt="" className="w-full h-full object-cover" /> : url ? (accept === 'doc' ? 'PDF' : 'MP4') : t('لا يوجد', 'None')}
      </div>
      {!ctx.disabled && <div className="flex flex-wrap gap-1.5">
        <button type="button" className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-white border border-sand" onClick={async () => { const p = await ctx.pickMedia(accept); if (p) onChange(p); }}>
          <ImagePlus size={14} />{path ? t('تغيير', 'Change') : t('اختيار', 'Choose')}</button>
        {path && <button type="button" className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-white border border-red-200 text-red-600" onClick={() => onChange('')}><X size={14} />{t('إزالة', 'Remove')}</button>}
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
            <button type="button" className="flex-1 min-w-0 flex items-center gap-1 text-start text-sm font-semibold truncate" onClick={() => setOpen(open === i ? null : i)}>
              <ChevronDown size={14} className={`shrink-0 transition ${open === i ? '' : '-rotate-90'}`} /><span className="truncate">{summary(item, i)}</span></button>
            {!ctx.disabled && <>
              <button type="button" className="p-1 rounded hover:bg-sand/30" aria-label={t('أعلى', 'Up')} onClick={() => onChange(move(value, i, -1))}><ArrowUp size={14} /></button>
              <button type="button" className="p-1 rounded hover:bg-sand/30" aria-label={t('أسفل', 'Down')} onClick={() => onChange(move(value, i, 1))}><ArrowDown size={14} /></button>
              <button type="button" className="p-1 rounded hover:bg-red-50 text-red-600" aria-label={t('حذف', 'Delete')} onClick={() => onChange(value.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
            </>}
          </div>
          {open === i && <div className="grid gap-3 p-3 border-t border-sand/60">
            {Object.entries(field.fields).map(([key, f]) => (
              <FieldEditor key={key} field={f} value={item[key]} ctx={ctx} onChange={(v) => onChange(value.map((x, j) => (j === i ? { ...x, [key]: v } : x)))} />
            ))}
          </div>}
        </div>
      ))}
      {!ctx.disabled && value.length < field.max && <button type="button" className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold border border-dashed border-sand hover:bg-sand/20"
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
          <BiEditor value={b.label} max={60} isAr={ctx.isAr} disabled={ctx.disabled} onChange={(l) => onChange(value.map((x, j) => (j === i ? { ...x, label: l } : x)))} />
          <LinkEditor value={b.link} ctx={ctx} onChange={(l) => l && onChange(value.map((x, j) => (j === i ? { ...x, link: l } : x)))} />
          <div className="flex items-center gap-2">
            <select className={inputClass} value={b.style} disabled={ctx.disabled} onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, style: e.target.value as SiteButton['style'] } : x)))}>
              {BUTTON_STYLES.map((s) => <option key={s} value={s}>{styles[s]}</option>)}</select>
            {!ctx.disabled && <button type="button" className="p-2 rounded-lg border border-red-200 text-red-600" aria-label={t('حذف', 'Delete')} onClick={() => onChange(value.filter((_, j) => j !== i))}><Trash2 size={14} /></button>}
          </div>
        </div>
      ))}
      {!ctx.disabled && value.length < max && <button type="button" className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold border border-dashed border-sand hover:bg-sand/20"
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
    case 'bi': return <Row title={title} hint={hint}><BiEditor value={(value as Bi) ?? { ar: '', en: '' }} max={field.max} rich={field.rich} isAr={isAr} disabled={ctx.disabled} onChange={onChange} /></Row>;
    case 'text': return <Row title={title} hint={hint}><input className={inputClass} dir={field.dir} maxLength={field.max} value={String(value ?? '')} disabled={ctx.disabled} onChange={(e) => onChange(e.target.value)} /></Row>;
    case 'num': return <Row title={title} hint={hint}><input className={inputClass} type="number" dir="ltr" min={field.min} max={field.max} step={field.step ?? 1} value={value === undefined ? '' : String(value)} disabled={ctx.disabled}
      onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))} /></Row>;
    case 'bool': return <label className="flex items-center gap-2 text-sm font-semibold cursor-pointer"><input type="checkbox" className="w-4 h-4 accent-copper" checked={value === true} disabled={ctx.disabled} onChange={(e) => onChange(e.target.checked)} />{title}</label>;
    case 'enum':
      return <Row title={title} hint={hint}>{field.values.length <= 4
        ? <div className="flex flex-wrap gap-1.5">{field.values.map((v) => <button key={v} type="button" disabled={ctx.disabled} onClick={() => onChange(v)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${value === v ? 'bg-copper text-white border-copper' : 'bg-white border-sand text-charcoal'}`}>{label(isAr, field.names[v] ?? { ar: v, en: v })}</button>)}</div>
        : <select className={inputClass} value={String(value ?? field.values[0])} disabled={ctx.disabled} onChange={(e) => onChange(e.target.value)}>
          {field.values.map((v) => <option key={v} value={v}>{label(isAr, field.names[v] ?? { ar: v, en: v })}</option>)}</select>}</Row>;
    case 'multi': {
      const list = Array.isArray(value) ? (value as string[]) : [];
      return <Row title={title} hint={hint}><div className="flex flex-wrap gap-1.5">{field.values.map((v) => {
        const on = list.includes(v);
        return <button key={v} type="button" disabled={ctx.disabled} onClick={() => onChange(on ? list.filter((x) => x !== v) : [...list, v])}
          className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border ${on ? 'bg-copper text-white border-copper' : 'bg-white border-sand text-charcoal'}`}>{label(isAr, field.names[v] ?? { ar: v, en: v })}</button>;
      })}</div></Row>;
    }
    case 'media': return <Row title={title} hint={hint}><MediaThumb path={String(value ?? '')} accept={field.accept} ctx={ctx} onChange={onChange} /></Row>;
    case 'medias': {
      const list = Array.isArray(value) ? (value as string[]) : [];
      return <Row title={`${title} (${list.length}/${field.max})`} hint={hint}><div className="grid grid-cols-3 gap-2">
        {list.map((p, i) => <div key={p} className="relative group aspect-[4/3] rounded-lg overflow-hidden border border-sand bg-sand/10">
          <img src={(ctx.api.mediaUrl(p) ?? '').replace(/\.webp$/, '-sm.webp')} alt="" className="w-full h-full object-cover" />
          {!ctx.disabled && <div className="absolute inset-x-0 bottom-0 flex justify-between bg-black/45 text-white opacity-0 group-hover:opacity-100 transition">
            <button type="button" className="p-1" aria-label={t('قبل', 'Earlier')} onClick={() => onChange(move(list, i, -1))}><ArrowUp size={13} className="rotate-[-90deg] rtl:rotate-90" /></button>
            <button type="button" className="p-1" aria-label={t('حذف', 'Delete')} onClick={() => onChange(list.filter((_, j) => j !== i))}><Trash2 size={13} /></button>
            <button type="button" className="p-1" aria-label={t('بعد', 'Later')} onClick={() => onChange(move(list, i, 1))}><ArrowUp size={13} className="rotate-90 rtl:-rotate-90" /></button>
          </div>}
        </div>)}
        {!ctx.disabled && list.length < field.max && <button type="button" className="aspect-[4/3] rounded-lg border border-dashed border-sand flex items-center justify-center text-charcoal/50 hover:bg-sand/20"
          onClick={async () => { const p = await ctx.pickMedia('image'); if (p && !list.includes(p)) onChange([...list, p]); }} aria-label={t('إضافة صورة', 'Add a photo')}><Plus size={18} /></button>}
      </div></Row>;
    }
    case 'link': return <Row title={title} hint={hint}><LinkEditor value={(value as LinkRef) ?? null} ctx={ctx} allowNone onChange={onChange} /></Row>;
    case 'buttons': return <Row title={title}><ButtonsEditor value={Array.isArray(value) ? (value as SiteButton[]) : []} max={field.max} ctx={ctx} onChange={onChange} /></Row>;
    case 'project': return <Row title={title} hint={hint}><select className={inputClass} value={String(value ?? '')} disabled={ctx.disabled} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t('بدون', 'None')}</option>{ctx.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Row>;
    case 'projects': {
      const list = Array.isArray(value) ? (value as string[]) : [];
      return <Row title={title} hint={hint}><div className="flex flex-wrap gap-1.5">{ctx.projects.map((p) => {
        const on = list.includes(p.id);
        return <button key={p.id} type="button" disabled={ctx.disabled} onClick={() => onChange(on ? list.filter((x) => x !== p.id) : [...list, p.id])}
          className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border ${on ? 'bg-copper text-white border-copper' : 'bg-white border-sand'}`}>{p.name}</button>;
      })}</div></Row>;
    }
    case 'url': return <Row title={title} hint={hint}><input className={inputClass} dir="ltr" placeholder="https://" value={String(value ?? '')} disabled={ctx.disabled} onChange={(e) => onChange(e.target.value.trim())} /></Row>;
    case 'date': return <Row title={title} hint={hint}><input className={inputClass} dir="ltr" type={field.time ? 'datetime-local' : 'date'} disabled={ctx.disabled}
      value={field.time ? (typeof value === 'string' && value ? new Date(value).toISOString().slice(0, 16) : '') : String(value ?? '').length === 7 ? `${value}-01` : String(value ?? '')}
      onChange={(e) => onChange(field.time ? (e.target.value ? new Date(`${e.target.value}:00+03:00`).toISOString() : '') : e.target.value)} /></Row>;
    case 'icon': return <Row title={title}><div className="grid grid-cols-9 gap-1">{ICONS.map((i) => <button key={i} type="button" title={i} disabled={ctx.disabled} onClick={() => onChange(i)}
      className={`h-8 rounded-lg border flex items-center justify-center ${value === i ? 'bg-copper/15 border-copper text-copper' : 'bg-white border-sand text-charcoal'}`}><span dangerouslySetInnerHTML={iconSvg(i)} /></button>)}</div></Row>;
    case 'strings': {
      const list = Array.isArray(value) ? (value as string[]) : [];
      return <Row title={title} hint={hint}><input className={inputClass} value={list.join('، ')} disabled={ctx.disabled}
        onChange={(e) => onChange(e.target.value.split(/[,،]/).map((x) => x.trim()).filter(Boolean).slice(0, field.max))} placeholder={t('افصل بفاصلة', 'Separate with commas')} /></Row>;
    }
    case 'items': return <Row title={title}><ItemsEditor field={field} value={Array.isArray(value) ? (value as Array<Record<string, unknown>>) : []} ctx={ctx} onChange={onChange} /></Row>;
  }
}
