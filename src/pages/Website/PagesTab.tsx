/**
 * Website → Pages (and the lists in News and Campaigns): the site's pages, each opened
 * in the builder. The main pages (home, about, contact, privacy, terms) always exist
 * and show a starter layout until edited; the company adds pages of its own, news
 * articles and landing pages. Each kind needs its own key (content.edit, news.edit,
 * campaigns.manage); app_site_admin checks it on every save.
 */
import { useState, useRef } from 'react';
import { FilePlus2, Pencil, Trash2 } from 'lucide-react';
import type { PageKind } from '@/lib/site/blocks';
import { Button, Panel } from '@/pages/Settings/Workspaces/ui';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { EmptyState } from '@/components/ui/standard/States';
import type { PageRow, WebsiteApi } from '@/lib/website/client';
import { errorText, formatWhen, tFor } from './parts';
import type { WebsiteHandle } from './useWebsite';
import type { BuilderTarget } from './builder/Builder';

const FIXED: Array<{ kind: PageKind; ar: string; en: string; path: string }> = [
  { kind: 'home', ar: 'الرئيسية', en: 'Home', path: '' }, { kind: 'about', ar: 'من نحن', en: 'About us', path: '/about' },
  { kind: 'contact', ar: 'تواصل معنا', en: 'Contact us', path: '/contact' }, { kind: 'privacy', ar: 'سياسة الخصوصية', en: 'Privacy policy', path: '/privacy' },
  { kind: 'terms', ar: 'الشروط والأحكام', en: 'Terms and conditions', path: '/terms' },
];

export function PageList({ api, site, isAr, kinds, canEdit, openBuilder, newLabel, empty, phoneBar = false }: {
  api: WebsiteApi; site: WebsiteHandle; isAr: boolean; kinds: PageKind[]; canEdit: boolean; openBuilder: (t: BuilderTarget) => void; newLabel: string; empty: string; phoneBar?: boolean;
}) {
  const t = tFor(isAr);
  // P3: one confirmation dialog for a delete; it keeps itself open and says why when the delete is refused.
  const [pending, setPending] = useState<PageRow | null>(null);
  const returnTo = useRef<HTMLElement | null>(null); // focus goes back to the Delete that opened the dialog
  const rows = site.state!.pages.filter((p) => kinds.includes(p.kind));
  const startNew = () => openBuilder({ kind: 'page', pageKind: kinds[0]! });
  const remove = async (p: PageRow) => {
    try { await api.pageDelete(p.id, p.version); }
    catch (e) { throw new Error(errorText(isAr, e)); }
    setPending(null);
    await site.reload();
  };
  const path = (p: PageRow) => (p.kind === 'post' ? `/news/${p.slug}` : `/${p.slug}`);
  return (
    <div>
      {canEdit && rows.length > 0 && <div className={phoneBar ? 'mb-3 hidden sm:block' : 'mb-3'}><Button onClick={startNew}><FilePlus2 size={15} />{newLabel}</Button></div>}
      {/* Phone: the tab's one main action stays reachable on the first screen as a local bottom bar (the panel sits below Main pages). */}
      {phoneBar && canEdit && rows.length > 0 && <div className="sm:hidden fixed inset-x-0 bottom-0 z-30 px-4 py-3 bg-brand-cream border-t border-sand"><div className="[&>button]:w-full [&>button]:min-h-11"><Button onClick={startNew}><FilePlus2 size={15} />{newLabel}</Button></div></div>}
      {rows.length ? <ul className="grid gap-2">{rows.map((p) => (
        <li key={p.id} className="flex flex-wrap items-center gap-3 bg-white border border-sand/60 rounded-xl px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="font-bold truncate">{(isAr ? p.title_ar : p.title_en) || p.title_ar || p.title_en || p.slug}</p>
            <p className="text-sm text-(--standard-earth)" dir="ltr">{path(p)}{p.kind === 'post' && p.settings.date ? ` · ${p.settings.date}` : ''}</p>
          </div>
          <span className={`text-sm font-bold px-2 py-0.5 rounded-full ${p.enabled ? 'bg-sand-light text-charcoal' : 'bg-sand/40 text-(--standard-earth)'}`}>{p.enabled ? t('ضمن الموقع', 'On the site') : t('مخفية', 'Hidden')}</span>
          <span className="text-sm text-(--standard-earth)">{formatWhen(isAr, p.updated_at)}</span>
          <Button tone="secondary" onClick={() => openBuilder({ kind: 'page', id: p.id, pageKind: p.kind })}><Pencil size={15} />{canEdit ? t('تحرير', 'Edit') : t('عرض', 'View')}</Button>
          {canEdit && <Button tone="secondary" label={t('حذف', 'Delete')} onClick={() => { returnTo.current = document.activeElement as HTMLElement | null; setPending(p); }}><Trash2 size={15} /></Button>}
        </li>))}</ul> : <EmptyState message={empty} action={canEdit ? { label: newLabel, onClick: startNew } : undefined} />}
      {pending && <ConfirmAction
        open
        onClose={() => { setPending(null); requestAnimationFrame(() => returnTo.current?.focus()); }}
        title={t('حذف هذه الصفحة؟', 'Delete this page?')}
        consequence={t('تختفي من الموقع مع النشر القادم، ولا تعود بعد الحذف.', 'It leaves the site with the next release and cannot be brought back.')}
        actionLabel={t('حذف الصفحة', 'Delete page')}
        onConfirm={() => remove(pending)}
      />}
    </div>
  );
}

export default function PagesTab({ api, site, isAr, openBuilder }: { api: WebsiteApi; site: WebsiteHandle; isAr: boolean; openBuilder: (t: BuilderTarget) => void }) {
  const t = tFor(isAr);
  const state = site.state!;
  return (
    <div className="pb-20 sm:pb-0">
      <Panel title={t('الصفحات الأساسية', 'Main pages')} hint={t('موجودة دائمًا. تعرض تصميمًا مبدئيًا حتى تعدّلها.', 'Always there. They show a starter layout until you edit them.')}>
        <ul className="grid gap-2">{FIXED.map((f) => {
          const row = state.pages.find((p) => p.kind === f.kind);
          return <li key={f.kind} className="flex flex-wrap items-center gap-3 border border-sand/60 rounded-xl px-4 py-3">
            <div className="min-w-0 flex-1"><p className="font-bold">{isAr ? f.ar : f.en}</p><p className="text-sm text-(--standard-earth)" dir="ltr">/ar{f.path}</p></div>
            <span className={`text-sm font-bold px-2 py-0.5 rounded-full ${row ? 'bg-copper/10 text-(--standard-earth)' : 'bg-sand/40 text-(--standard-earth)'}`}>{row ? t(`${Number(row.blocks)} أقسام`, `${Number(row.blocks)} sections`) : t('التصميم المبدئي', 'Starter layout')}</span>
            <Button tone="secondary" onClick={() => openBuilder({ kind: 'page', id: row?.id, pageKind: f.kind })}><Pencil size={15} />{state.can.content ? t('تحرير', 'Edit') : t('عرض', 'View')}</Button>
          </li>;
        })}</ul>
      </Panel>
      <Panel title={t('صفحاتكم', 'Your pages')} hint={t('أي صفحة تريدونها: للمستثمرين، للشراكات، لخدماتكم. تُبنى من الأقسام نفسها.', 'Any page you want: investors, partners, your services. Built from the same sections.')}>
        <PageList api={api} site={site} isAr={isAr} kinds={['custom']} canEdit={state.can.content} openBuilder={openBuilder} phoneBar newLabel={t('صفحة جديدة', 'New page')} empty={t('لا صفحات خاصة بعد.', 'No pages of your own yet.')} />
      </Panel>
    </div>
  );
}
