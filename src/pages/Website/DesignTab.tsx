/**
 * Website → Design: how the whole site looks and what every page shares. Five
 * templates shown as live miniatures of the company's own home page, then colours,
 * surface, fonts, corners, header, footer and button shape; the menus, the phone action
 * bar and the announcement line; the texts in every page; and the display choices for
 * prices and unit pages. A live preview follows every change. Everything saves itself
 * as a draft and reaches the site with the next release.
 *
 * The design and menus need website.design.edit; the texts and display choices,
 * website.content.edit (useSiteDraft, app_site_admin 'site_save').
 */
import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import {
  applyTemplate, BUTTON_SHAPES, FONTS, FONT_KEYS, FOOTERS, HEADERS, RADII, SOCIAL_KEYS, SOCIAL_NAMES, SURFACES, TEMPLATES, TEMPLATE_NAMES, cleanSiteDraft, newBlockId,
  type Bi, type FooterColumn, type MediaKind, type MenuItem, type SiteDraft, type Theme,
} from '@/lib/site/blocks';
import { phoneDigits } from '@/lib/site/settings';
import { Field, Panel, inputClass } from '@/pages/Settings/Workspaces/ui';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import type { PreviewData, WebsiteApi } from '@/lib/website/client';
import { errorText, Notice, tFor, Toggle } from './parts';
import type { WebsiteHandle } from './useWebsite';
import { useSiteDraft } from './useSiteDraft';
import { FieldEditor, LinkEditor, type FieldContext } from './builder/fields';
import MediaLibrary from './builder/MediaLibrary';
import { renderPreview } from './builder/preview';

function Mini({ html, label, on, onPick, disabled }: { html: string; label: string; on: boolean; onPick: () => void; disabled: boolean }) {
  return (
    <button type="button" onClick={onPick} disabled={disabled} className={`text-start rounded-2xl border-2 overflow-hidden bg-white transition ${on ? 'border-copper ring-4 ring-copper/15' : 'border-sand/70 hover:border-copper/60'}`}>
      <div className="relative h-44 overflow-hidden pointer-events-none">
        <iframe title={label} srcDoc={html} tabIndex={-1} className="absolute top-0 start-0 border-0 origin-top-left rtl:origin-top-right" style={{ width: 1280, height: 880, transform: 'scale(0.22)' }} />
      </div>
      <p className="px-3 py-2 text-base font-bold border-t border-sand/60">{label}</p>
    </button>
  );
}

function Choice<T extends string>({ value, values, names, onChange, disabled }: { value: T; values: readonly T[]; names: Record<string, string>; onChange: (v: T) => void; disabled: boolean }) {
  return <div className="flex flex-wrap gap-1.5">{values.map((v) => <button key={v} type="button" disabled={disabled} onClick={() => onChange(v)}
    className={`px-3 py-1.5 rounded-lg text-sm font-bold border ${value === v ? 'bg-copper text-white border-copper' : 'bg-white border-sand'}`}>{names[v] ?? v}</button>)}</div>;
}

export default function DesignTab({ api, site, isAr }: { api: WebsiteApi; site: WebsiteHandle; isAr: boolean }) {
  const t = tFor(isAr);
  const state = site.state!;
  const d = useSiteDraft(api, site, isAr);
  const canDesign = state.can.design, canContent = state.can.content;
  const [data, setData] = useState<PreviewData | null>(null);
  const [lang, setLang] = useState<'ar' | 'en'>(isAr ? 'ar' : 'en');
  const [media, setMedia] = useState<{ accept: MediaKind; resolve: (p: string | null) => void } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api.pageGet({ kind: 'home' })
      .then(({ page }) => api.previewData({ page: { id: page?.id ?? 'home', kind: 'home', slug: 'home', blocks: Array.isArray(page?.blocks) ? page!.blocks : [] } }))
      .then(setData)
      .catch((e) => { console.error('[website] design preview', e); setError(errorText(isAr, e)); });
  }, [api, isAr]);

  const theme = d.draft.theme;
  const setTheme = (patch: Partial<Theme>) => d.update({ theme: { ...theme, ...patch } });
  const draw = (draft: SiteDraft, l: 'ar' | 'en', editor = false) => {
    if (!data) return '';
    const page = data.page;
    try {
      return renderPreview({
        site: data.site, draft: draft as unknown as Record<string, unknown>, lang: l, editor, mediaBase: api.mediaBase(), storageBase: api.storageBase(),
        target: { kind: 'page', pageKind: 'home', id: page?.id ?? '', slug: 'home', title: page?.title ?? { ar: '', en: '' }, blocks: page?.blocks ?? [], settings: {}, units: page?.units ?? {} },
      });
    } catch (e) {
      console.error('[website] design render', e);
      return '';
    }
  };
  const minis = useMemo(() => Object.fromEntries(TEMPLATES.map((tpl) => [tpl, draw(cleanSiteDraft({ ...d.raw, theme: applyTemplate(theme, tpl) }), lang)])),
    // Only the content, not the chosen template, changes the miniatures.
    [data, lang, d.raw.menus, d.raw.tagline, theme.primary]); // eslint-disable-line react-hooks/exhaustive-deps
  const [live, setLive] = useState('');
  useEffect(() => { const h = setTimeout(() => setLive(draw(d.draft, lang)), 200); return () => clearTimeout(h); }, [d.draft, data, lang]); // eslint-disable-line react-hooks/exhaustive-deps

  const fieldCtx: FieldContext = {
    isAr, api, disabled: !canDesign,
    projects: state.projects.filter((p) => p.site).map((p) => ({ id: p.project_id, name: (isAr ? p.site?.name_ar : p.site?.name_en) || p.project_name })),
    pages: state.pages.filter((p) => p.kind !== 'post').map((p) => ({ id: p.id, name: (isAr ? p.title_ar : p.title_en) || p.title_ar || p.slug })),
    posts: state.pages.filter((p) => p.kind === 'post').map((p) => ({ id: p.id, name: (isAr ? p.title_ar : p.title_en) || p.slug })),
    pickMedia: (accept) => new Promise((resolve) => setMedia({ accept, resolve })),
  };
  const contentCtx = { ...fieldCtx, disabled: !canContent };
  const menus = d.draft.menus;
  const setMenus = (patch: Partial<SiteDraft['menus']>) => d.update({ menus: { ...menus, ...patch } });
  const items = (list: MenuItem[], onChange: (v: MenuItem[]) => void, max: number) => (
    <div className="grid gap-2">
      {list.map((m, i) => <div key={m.id} className="grid gap-2 border border-sand rounded-xl p-2.5 bg-white">
        <div className="grid grid-cols-2 gap-2">
          <input aria-label={t(`اسم الرابط ${i + 1} بالعربية`, `Link ${i + 1} name, Arabic`)} className={inputClass} dir="rtl" maxLength={40} value={m.label.ar} disabled={!canDesign} placeholder="العربية" onChange={(e) => onChange(list.map((x, j) => (j === i ? { ...x, label: { ...x.label, ar: e.target.value } } : x)))} />
          <input aria-label={t(`اسم الرابط ${i + 1} بالإنجليزية`, `Link ${i + 1} name, English`)} className={inputClass} dir="ltr" maxLength={40} value={m.label.en} disabled={!canDesign} placeholder="English" onChange={(e) => onChange(list.map((x, j) => (j === i ? { ...x, label: { ...x.label, en: e.target.value } } : x)))} />
        </div>
        <div className="flex gap-2 items-start"><div className="flex-1"><LinkEditor value={m.link} ctx={fieldCtx} onChange={(l) => l && onChange(list.map((x, j) => (j === i ? { ...x, link: l } : x)))} /></div>
          {canDesign && <span className="flex">
            <button type="button" className="p-2 min-h-11 min-w-11 sm:min-h-10 sm:min-w-10 inline-flex items-center justify-center" aria-label={t('أعلى', 'Up')} onClick={() => i > 0 && onChange(list.map((x, j) => (j === i - 1 ? list[i]! : j === i ? list[i - 1]! : x)))}><ArrowUp size={14} /></button>
            <button type="button" className="p-2 min-h-11 min-w-11 sm:min-h-10 sm:min-w-10 inline-flex items-center justify-center" aria-label={t('أسفل', 'Down')} onClick={() => i < list.length - 1 && onChange(list.map((x, j) => (j === i + 1 ? list[i]! : j === i ? list[i + 1]! : x)))}><ArrowDown size={14} /></button>
            <button type="button" className="p-2 min-h-11 min-w-11 sm:min-h-10 sm:min-w-10 inline-flex items-center justify-center text-brand-earth" aria-label={t('حذف', 'Delete')} onClick={() => onChange(list.filter((_, j) => j !== i))}><Trash2 size={14} /></button></span>}
        </div>
      </div>)}
      {canDesign && list.length < max && <button type="button" className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-base font-bold border border-dashed border-sand hover:bg-sand/20"
        onClick={() => onChange([...list, { id: newBlockId(), label: { ar: 'رابط', en: 'Link' }, link: { type: 'system', page: 'projects' } }])}><Plus size={15} />{t('رابط', 'Link')}</button>}
    </div>
  );
  const fontNames = Object.fromEntries(FONT_KEYS.map((k) => [k, `${FONTS[k].name}${FONTS[k].google ? ' ·G' : ''}`]));
  const bi = (label: string, value: Bi, onChange: (v: Bi) => void, max: number, area = false) => (
    <Field label={label}><div className="grid md:grid-cols-2 gap-2">
      {area ? <textarea aria-label={`${label}: ${t('بالعربية', 'Arabic')}`} className={inputClass} dir="rtl" rows={2} maxLength={max} disabled={!canContent} value={value.ar} onChange={(e) => onChange({ ...value, ar: e.target.value })} placeholder="العربية" />
        : <input aria-label={`${label}: ${t('بالعربية', 'Arabic')}`} className={inputClass} dir="rtl" maxLength={max} disabled={!canContent} value={value.ar} onChange={(e) => onChange({ ...value, ar: e.target.value })} placeholder="العربية" />}
      {area ? <textarea aria-label={`${label}: ${t('بالإنجليزية', 'English')}`} className={inputClass} dir="ltr" rows={2} maxLength={max} disabled={!canContent} value={value.en} onChange={(e) => onChange({ ...value, en: e.target.value })} placeholder="English" />
        : <input aria-label={`${label}: ${t('بالإنجليزية', 'English')}`} className={inputClass} dir="ltr" maxLength={max} disabled={!canContent} value={value.en} onChange={(e) => onChange({ ...value, en: e.target.value })} placeholder="English" />}
    </div></Field>
  );
  const status = { saved: t('محفوظ كمسودة · يظهر في الموقع بعد النشر', 'Saved as a draft · on the site after publishing'), dirty: t('سيُحفظ…', 'Saving soon…'), saving: t('جارٍ الحفظ…', 'Saving…'), error: t('لم يُحفظ', 'Not saved') }[d.status];

  return (
    <div className="grid xl:grid-cols-[minmax(0,1fr)_440px] gap-5 items-start">
      <div>
        {(error || d.error) && <Notice tone="error">{error || d.error}</Notice>}
        <p className="text-sm text-(--standard-earth) mb-3">{status}</p>
        <Panel title={t('القالب', 'Template')} hint={t('كل قالب شكل كامل للموقع. تبقى صفحاتكم ومحتواها كما هي، ويمكن تعديل أي جزء بعده.', 'Each template is a complete look. Your pages and content stay as they are, and you can change any part after.')}>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">{TEMPLATES.map((tpl) => <Mini key={tpl} html={minis[tpl] ?? ''} on={theme.template === tpl} disabled={!canDesign}
            label={`${isAr ? TEMPLATE_NAMES[tpl].ar : TEMPLATE_NAMES[tpl].en} · ${isAr ? TEMPLATE_NAMES[tpl].about.ar : TEMPLATE_NAMES[tpl].about.en}`}
            onPick={() => d.update({ theme: applyTemplate(theme, tpl) })} />)}</div>
        </Panel>
        <Panel title={t('الألوان والخطوط والشكل', 'Colours, fonts and shape')}>
          <div className="grid gap-4">
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label={t('لون الهوية (فارغ: لون ملف الشركة)', 'Brand colour (empty: the company profile\'s)')}>
                <div className="flex gap-2"><input type="color" className="h-10 w-14 rounded-lg border border-sand" value={theme.primary || state.company?.primary_color || '#374151'} disabled={!canDesign} onChange={(e) => setTheme({ primary: e.target.value })} />
                  {theme.primary && canDesign && <button type="button" className="text-base font-bold text-(--standard-earth)" onClick={() => setTheme({ primary: '' })}>{t('لون الشركة', 'Company colour')}</button>}</div></Field>
              <Field label={t('لون التمييز', 'Accent colour')}>
                <div className="flex gap-2"><input type="color" className="h-10 w-14 rounded-lg border border-sand" value={theme.accent || theme.primary || state.company?.primary_color || '#374151'} disabled={!canDesign} onChange={(e) => setTheme({ accent: e.target.value })} />
                  {theme.accent && canDesign && <button type="button" className="text-base font-bold text-(--standard-earth)" onClick={() => setTheme({ accent: '' })}>{t('مثل لون الهوية', 'Same as brand')}</button>}</div></Field>
            </div>
            <Field label={t('خلفية الموقع', 'Background')}><Choice value={theme.surface} values={SURFACES} disabled={!canDesign} onChange={(v) => setTheme({ surface: v })}
              names={{ light: t('فاتحة', 'Light'), warm: t('دافئة', 'Warm'), cool: t('باردة', 'Cool'), dark: t('داكنة', 'Dark') }} /></Field>
            <div className="grid sm:grid-cols-2 gap-3">
              {/* P4: 25 fonts is a long list, so the standard search picker; the font itself stays the company's choice. */}
              <SearchPicker label={t('خط النصوص', 'Text font')} value={theme.font} disabled={!canDesign}
                options={FONT_KEYS.map((k) => ({ value: k, label: fontNames[k] ?? k }))} onChange={(v) => setTheme({ font: v as Theme['font'] })} />
              <SearchPicker label={t('خط العناوين', 'Heading font')} value={theme.heading_font ?? ''} disabled={!canDesign}
                options={[{ value: '', label: t('مثل خط النصوص', 'Same as text') }, ...FONT_KEYS.map((k) => ({ value: k, label: fontNames[k] ?? k }))]}
                onChange={(v) => setTheme({ heading_font: v as Theme['heading_font'] })} />
            </div>
            <p className="text-sm text-(--standard-earth) -mt-2">{t('·G: يُحمَّل من خطوط Google؛ تاجوال وأميري من خادم الموقع نفسه.', '·G: loads from Google Fonts; Tajawal and Amiri come from the site\'s own server.')}</p>
            <Field label={t('الزوايا', 'Corners')}><Choice value={theme.radius} values={RADII} disabled={!canDesign} onChange={(v) => setTheme({ radius: v })} names={{ sharp: t('حادة', 'Sharp'), soft: t('ناعمة', 'Soft'), round: t('دائرية', 'Round') }} /></Field>
            <Field label={t('الأزرار', 'Buttons')}><Choice value={theme.buttons} values={BUTTON_SHAPES} disabled={!canDesign} onChange={(v) => setTheme({ buttons: v })} names={{ solid: t('ممتلئة', 'Solid'), outline: t('بحدود', 'Outline'), pill: t('كبسولة', 'Pill') }} /></Field>
            <Field label={t('رأس الصفحة', 'Header')}><Choice value={theme.header} values={HEADERS} disabled={!canDesign} onChange={(v) => setTheme({ header: v })} names={{ solid: t('ثابت', 'Solid'), overlay: t('شفاف فوق الصورة', 'Over the photo'), centered: t('الشعار في الوسط', 'Centred logo') }} /></Field>
            <Field label={t('التذييل', 'Footer')}><Choice value={theme.footer} values={FOOTERS} disabled={!canDesign} onChange={(v) => setTheme({ footer: v })} names={{ dark: t('داكن', 'Dark'), light: t('فاتح', 'Light'), brand: t('بلون الهوية', 'Brand colour') }} /></Field>
          </div>
        </Panel>
        <Panel title={t('القوائم', 'Menus')} hint={t('فارغة: تُبنى القائمة من صفحات الموقع تلقائيًا.', 'Empty: the menu is made from the site\'s pages.')}>
          <div className="grid gap-5">
            <div><p className="text-base font-bold text-(--standard-earth) mb-2">{t('القائمة العلوية', 'Top menu')}</p>{items(menus.header, (v) => setMenus({ header: v }), 8)}</div>
            <div><p className="text-base font-bold text-(--standard-earth) mb-2">{t('زر القائمة', 'Menu button')}</p>
              {menus.cta ? <div className="grid gap-2 border border-sand rounded-xl p-2.5"><div className="grid grid-cols-2 gap-2">
                <input aria-label={t('نص زر القائمة بالعربية', 'Menu button text, Arabic')} className={inputClass} dir="rtl" value={menus.cta.label.ar} disabled={!canDesign} onChange={(e) => setMenus({ cta: { ...menus.cta!, label: { ...menus.cta!.label, ar: e.target.value } } })} />
                <input aria-label={t('نص زر القائمة بالإنجليزية', 'Menu button text, English')} className={inputClass} dir="ltr" value={menus.cta.label.en} disabled={!canDesign} onChange={(e) => setMenus({ cta: { ...menus.cta!, label: { ...menus.cta!.label, en: e.target.value } } })} /></div>
                <LinkEditor value={menus.cta.link} ctx={fieldCtx} onChange={(l) => l && setMenus({ cta: { ...menus.cta!, link: l } })} />
                {canDesign && <button type="button" className="text-base font-bold text-brand-earth text-start" onClick={() => setMenus({ cta: null })}>{t('رجوع إلى «سجّل اهتمامك»', 'Back to "Register your interest"')}</button>}</div>
                : canDesign && <button type="button" className="text-base font-bold text-(--standard-earth)" onClick={() => setMenus({ cta: { label: { ar: 'احجز زيارة', en: 'Book a visit' }, link: { type: 'system', page: 'book' }, style: 'primary' } })}>{t('تخصيص الزر', 'Customise the button')}</button>}</div>
            <div><p className="text-base font-bold text-(--standard-earth) mb-2">{t('أعمدة التذييل', 'Footer columns')}</p>
              {menus.footer.map((col: FooterColumn, i) => <div key={col.id} className="border border-sand rounded-xl p-2.5 mb-2 grid gap-2">
                <div className="flex gap-2"><input aria-label={t(`عنوان العمود ${i + 1} بالعربية`, `Column ${i + 1} title, Arabic`)} className={inputClass} dir="rtl" value={col.title.ar} disabled={!canDesign} placeholder="العنوان" onChange={(e) => setMenus({ footer: menus.footer.map((c, j) => (j === i ? { ...c, title: { ...c.title, ar: e.target.value } } : c)) })} />
                  <input aria-label={t(`عنوان العمود ${i + 1} بالإنجليزية`, `Column ${i + 1} title, English`)} className={inputClass} dir="ltr" value={col.title.en} disabled={!canDesign} placeholder="Title" onChange={(e) => setMenus({ footer: menus.footer.map((c, j) => (j === i ? { ...c, title: { ...c.title, en: e.target.value } } : c)) })} />
                  {canDesign && <button type="button" className="p-2 min-h-11 min-w-11 sm:min-h-10 sm:min-w-10 inline-flex items-center justify-center text-brand-earth" aria-label={t('حذف', 'Delete')} onClick={() => setMenus({ footer: menus.footer.filter((_, j) => j !== i) })}><Trash2 size={14} /></button>}</div>
                {items(col.items, (v) => setMenus({ footer: menus.footer.map((c, j) => (j === i ? { ...c, items: v } : c)) }), 10)}</div>)}
              {canDesign && menus.footer.length < 4 && <button type="button" className="text-base font-bold text-(--standard-earth)" onClick={() => setMenus({ footer: [...menus.footer, { id: newBlockId(), title: { ar: 'روابط', en: 'Links' }, items: [] }] })}>+ {t('عمود', 'Column')}</button>}</div>
            <Toggle checked={menus.phone_bar} disabled={!canDesign} onChange={(v) => setMenus({ phone_bar: v })} label={t('شريط أزرار الاتصال أسفل شاشة الجوال', 'Call, WhatsApp and request bar at the bottom of phones')} />
            <div><p className="text-base font-bold text-(--standard-earth) mb-2">{t('شريط الإعلان أعلى الموقع', 'Announcement line above the menu')}</p>
              <div className="grid md:grid-cols-2 gap-2 mb-2">
                <input aria-label={t('نص شريط الإعلان بالعربية', 'Announcement text, Arabic')} className={inputClass} dir="rtl" maxLength={160} disabled={!canDesign} value={menus.announcement?.text.ar ?? ''} placeholder="مثال: عرض الإطلاق متاح الآن" onChange={(e) => setMenus({ announcement: { text: { ar: e.target.value, en: menus.announcement?.text.en ?? '' }, link: menus.announcement?.link ?? null } })} />
                <input aria-label={t('نص شريط الإعلان بالإنجليزية', 'Announcement text, English')} className={inputClass} dir="ltr" maxLength={160} disabled={!canDesign} value={menus.announcement?.text.en ?? ''} placeholder="e.g. Launch offer now on" onChange={(e) => setMenus({ announcement: { text: { ar: menus.announcement?.text.ar ?? '', en: e.target.value }, link: menus.announcement?.link ?? null } })} /></div>
              {menus.announcement && <LinkEditor value={menus.announcement.link} allowNone ctx={fieldCtx} onChange={(l) => setMenus({ announcement: { ...menus.announcement!, link: l } })} />}</div>
          </div>
        </Panel>
        <Panel title={t('نصوص كل الصفحات', 'Texts on every page')}>
          <div className="grid gap-3">
            {bi(t('الشعار النصي (يظهر مع اسم الشركة)', 'Tagline (next to the company name)'), d.draft.tagline, (v) => d.update({ tagline: v }), 160)}
            {bi(t('نبذة التذييل', 'Footer text'), d.draft.footer_text, (v) => d.update({ footer_text: v }), 400, true)}
            {bi(t('ساعات العمل', 'Working hours'), d.draft.hours, (v) => d.update({ hours: v }), 200)}
            {bi(t('وصف الموقع في Google', 'Site description for Google'), d.draft.seo_description, (v) => d.update({ seo_description: v }), 300, true)}
            <Field label={t('رقم واتساب الموقع (فارغ: هاتف الشركة)', 'Site WhatsApp number (empty: the company phone)')}>
              <input className={inputClass} dir="ltr" disabled={!canContent} defaultValue={d.draft.whatsapp} placeholder="9665XXXXXXXX" onBlur={(e) => d.update({ whatsapp: phoneDigits(e.target.value) })} /></Field>
            <FieldEditor field={{ k: 'media', accept: 'image', label: { ar: 'صورة المشاركة (عند مشاركة الروابط)', en: 'Share image (when links are shared)' } }} value={d.draft.share_image} ctx={contentCtx} onChange={(v) => d.update({ share_image: String(v || '') })} />
            <div className="grid md:grid-cols-2 gap-2">{SOCIAL_KEYS.map((k) => <Field key={k} label={SOCIAL_NAMES[k]}><input className={inputClass} dir="ltr" disabled={!canContent} defaultValue={d.draft.social[k] ?? ''} placeholder="https://"
              onBlur={(e) => d.update({ social: { ...d.draft.social, [k]: e.target.value.trim() } })} /></Field>)}</div>
          </div>
        </Panel>
        <Panel title={t('الأسعار وصفحات الوحدات', 'Prices and unit pages')}>
          <div className="grid gap-3">
            <Field label={t('عرض الأسعار', 'Prices')}><Choice value={d.draft.price_display} values={['unit', 'range', 'hidden'] as const} disabled={!canContent} onChange={(v) => d.update({ price_display: v })}
              names={{ unit: t('سعر كل وحدة متاحة', 'Each available unit'), range: t('النطاق فقط', 'The range only'), hidden: t('عند الطلب', 'On request') }} /></Field>
            <Toggle checked={d.draft.show_sold_units} disabled={!canContent} onChange={(v) => d.update({ show_sold_units: v })} label={t('إظهار الوحدات المباعة (بدون سعر)', 'Show sold units (without a price)')} />
            <Toggle checked={d.draft.show_registration} disabled={!canContent} onChange={(v) => d.update({ show_registration: v })} label={t('رقم السجل التجاري في التذييل', 'The commercial registration in the footer')} />
            <Toggle checked={d.draft.unit_page.calculator} disabled={!canContent} onChange={(v) => d.update({ unit_page: { ...d.draft.unit_page, calculator: v } })} label={t('حاسبة الدفعات والتمويل في صفحة الوحدة', 'Payment and mortgage calculators on unit pages')} />
            <Toggle checked={d.draft.unit_page.reserve} disabled={!canContent} onChange={(v) => d.update({ unit_page: { ...d.draft.unit_page, reserve: v } })} label={t('زر طلب الحجز في صفحة الوحدة', 'The reservation request on unit pages')} />
            <Toggle checked={d.draft.unit_page.similar} disabled={!canContent} onChange={(v) => d.update({ unit_page: { ...d.draft.unit_page, similar: v } })} label={t('وحدات مشابهة متاحة', 'Similar available units')} />
            <Toggle checked={d.draft.unit_page.share} disabled={!canContent} onChange={(v) => d.update({ unit_page: { ...d.draft.unit_page, share: v } })} label={t('زر المشاركة', 'The share button')} />
          </div>
        </Panel>
      </div>
      <aside className="xl:sticky xl:top-4">
        <div className="flex items-center justify-between mb-2"><p className="text-base font-bold">{t('المعاينة', 'Preview')}</p>
          <div className="flex gap-0.5 bg-sand/25 rounded-lg p-0.5">{(['ar', 'en'] as const).map((l) => <button key={l} type="button" onClick={() => setLang(l)} className={`px-2 py-1 rounded-md text-sm font-bold ${lang === l ? 'bg-white shadow text-(--standard-earth)' : 'text-(--standard-earth)'}`}>{l === 'ar' ? 'ع' : 'EN'}</button>)}</div></div>
        <div className="relative h-[70vh] overflow-hidden rounded-2xl border border-sand/70 bg-white">
          <iframe title={t('المعاينة', 'Preview')} srcDoc={live} className="absolute top-0 start-0 border-0 origin-top-left rtl:origin-top-right" style={{ width: 1280, height: '200%', transform: 'scale(0.34)' }} />
        </div>
      </aside>
      {media && <MediaLibrary api={api} open accept={media.accept} isAr={isAr} canUpload={state.can.upload} onClose={() => { media.resolve(null); setMedia(null); }} onPick={(p) => { media.resolve(p); setMedia(null); }} />}
    </div>
  );
}
