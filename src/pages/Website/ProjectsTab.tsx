/**
 * Website → Project pages: every project in inventory and its page on the site. A page
 * is added in one click (named and addressed from the project), then opened in the
 * builder to arrange its sections and set its words, photos and prices. Units, prices
 * and availability are never typed here: they come live from inventory.
 */
import { Building2, ExternalLink, Pencil, Plus } from 'lucide-react';
import { Button, Panel } from '@/pages/Settings/Workspaces/ui';
import type { WebsiteApi } from '@/lib/website/client';
import { tFor } from './parts';
import { EmptyState } from '@/components/ui/standard/States';
import type { WebsiteHandle } from './useWebsite';
import type { BuilderTarget } from './builder/Builder';

export default function ProjectsTab({ api, site, isAr, openBuilder }: { api: WebsiteApi; site: WebsiteHandle; isAr: boolean; openBuilder: (t: BuilderTarget) => void }) {
  const t = tFor(isAr);
  const state = site.state!;
  const address = state.settings.primary_domain || state.settings.domains[0] || '';
  return (
    <Panel title={t('صفحات المشاريع', 'Project pages')} hint={t('الوحدات والأسعار والتوفر من المخزون مباشرة: ما يحدّثه فريق المبيعات يظهر في الموقع خلال دقيقة.', 'Units, prices and availability come straight from inventory: what Sales updates shows on the site within a minute.')}>
      {state.projects.length ? <ul className="grid gap-2">{state.projects.map((p) => {
        const page = p.site;
        return <li key={p.project_id} className="flex flex-wrap items-center gap-3 border border-sand/60 rounded-xl px-4 py-3 bg-white">
          <span className="w-12 h-12 rounded-xl bg-copper/10 text-(--standard-earth) grid place-items-center shrink-0 overflow-hidden">{page?.cover_image
            ? <img src={(api.mediaUrl(page.cover_image) ?? '').replace(/\.webp$/, '-sm.webp')} alt="" className="w-full h-full object-cover" /> : <Building2 size={18} />}</span>
          <div className="min-w-0 flex-1">
            <p className="font-bold truncate">{(isAr ? page?.name_ar : page?.name_en) || p.project_name}</p>
            <p className="text-sm text-(--standard-earth)">{t(`${p.available} متاحة من ${p.units}`, `${p.available} of ${p.units} available`)}{page ? <> · <span dir="ltr">/projects/{page.slug}</span></> : ''}</p>
          </div>
          {page ? <span className={`text-sm font-bold px-2 py-0.5 rounded-full ${page.enabled ? 'bg-sand-light text-charcoal' : 'bg-sand/40 text-(--standard-earth)'}`}>{page.enabled ? t('ضمن الموقع', 'On the site') : t('مسودة', 'Draft')}</span>
            : <span className="text-sm font-bold px-2 py-0.5 rounded-full bg-sand/40 text-(--standard-earth)">{t('بلا صفحة', 'No page')}</span>}
          {page?.enabled && address && <a className="text-(--standard-earth)" href={`https://${address}/ar/projects/${page.slug}`} target="_blank" rel="noopener noreferrer" aria-label={t('افتح في الموقع', 'Open on the site')}><ExternalLink size={16} /></a>}
          <Button tone={page ? 'secondary' : 'primary'} disabled={!page && !state.can.content} onClick={() => openBuilder({ kind: 'project', projectId: p.project_id })}>
            {page ? <><Pencil size={15} />{state.can.content ? t('تحرير الصفحة', 'Edit the page') : t('عرض', 'View')}</> : <><Plus size={15} />{t('أنشئ صفحة', 'Make a page')}</>}</Button>
        </li>;
      })}</ul> : <EmptyState message={t('لا مشاريع في المخزون بعد.', 'No projects in inventory yet.')} />}
    </Panel>
  );
}
