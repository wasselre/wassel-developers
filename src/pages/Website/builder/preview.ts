/**
 * The builder's live preview: the public site's own renderer (api/_lib/site), run in
 * the browser on the drafts being edited, so what staff see is what visitors will get.
 * The page is drawn in "editor" mode: blocks are outlined, a click chooses one, and
 * links and forms lead nowhere.
 */
import type { Block, PageKind, PageSettings } from '@/lib/site/blocks';
import { contextDraft, type PageContext } from '../../../../api/_lib/site/layout';
import { blockPage, postPage, projectPage } from '../../../../api/_lib/site/pages';
import type { Route } from '../../../../api/_lib/site/routes';
import type { PageDetail, ProjectDetail, SiteData } from '../../../../api/_lib/site/types';

export type PreviewTarget =
  | { kind: 'page'; pageKind: PageKind; id: string; slug: string; title: { ar: string; en: string }; blocks: Block[]; settings: PageSettings; units: PageDetail['units'] }
  | { kind: 'project'; project: ProjectDetail; blocks: Block[] };

export interface PreviewInput {
  site: SiteData;
  draft: Record<string, unknown>;
  lang: 'ar' | 'en';
  target: PreviewTarget;
  mediaBase: string;
  storageBase: string;
  editor?: boolean;
}

function routeOf(target: PreviewTarget, lang: 'ar' | 'en'): Route {
  if (target.kind === 'project') return { kind: 'project', lang, slug: target.project.slug };
  switch (target.pageKind) {
    case 'home': return { kind: 'home', lang };
    case 'about': case 'contact': case 'privacy': case 'terms': return { kind: 'page', lang, page: target.pageKind };
    case 'post': return { kind: 'post', lang, slug: target.slug || 'draft' };
    default: return { kind: 'custom', lang, slug: target.slug || 'draft' };
  }
}

export function renderPreview(o: PreviewInput): string {
  const site: SiteData = { ...o.site, draft: o.draft as unknown as SiteData['draft'] };
  const ctx: PageContext = {
    lang: o.lang, site, draft: contextDraft(site), base: '/site', origin: '', preview: true, editor: o.editor !== false,
    storageBase: o.storageBase, mediaBase: o.mediaBase, route: routeOf(o.target, o.lang), query: new URLSearchParams(),
    now: new Date(), ld: [], h1: false,
  };
  if (o.target.kind === 'project') return projectPage(ctx, { ...o.target.project, blocks: o.target.blocks });
  const t = o.target;
  const page: PageDetail = { id: t.id, kind: t.pageKind, slug: t.slug, title: t.title, settings: t.settings, blocks: t.blocks, units: t.units };
  return t.pageKind === 'post' ? postPage(ctx, page) : blockPage(ctx, page, t.pageKind);
}
