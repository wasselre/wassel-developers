/**
 * Lane: the marketing home (Officer: Marketing design). The busy day reads the same posts, projects and notices as the
 * other lanes; `?home=` shows the other days, and only then changes the shared sample data:
 *   ?home=quiet   nothing is waiting on anyone
 *   ?home=first   a company's first day: no project, no post, nothing set up
 *   ?home=failed  the check of what is waiting fails, and so does a second try
 *   ?home=loading the check never answers
 *   ?home=many    eight projects
 *   ?home=bare    the same posts, none with a design yet, and the planned ones name no platform
 *   ?home=empty   the same work with no date, so no post at all
 */
import { marketingWorkspaceFixture } from '@/dev/marketingWorkspacePreview';
import type { Attention, ProjectSummary, Readiness } from '@/pages/Marketing/workspace/api';
import { uuid, type Lane } from '../base';

const state = new URLSearchParams(window.location.search).get('home');
const api = marketingWorkspaceFixture.api, view = api.view.bind(api);

if (state) {
  api.view = (async (action: string, payload?: Record<string, unknown>) => {
    if (state === 'failed' && action === 'attention') throw new Error('sample_read_failure');
    if (state === 'loading' && action === 'attention') return new Promise(() => undefined);
    if (state === 'quiet' || state === 'first') {
      if (action === 'attention') return { stale: [], facts_changed: [], meta_changes: [], notices: [] } satisfies Attention;
      if (action === 'freshness') return {};
    }
    if (state === 'first') {
      if (action === 'projects') return { projects: [] as ProjectSummary[] };
      if (action === 'readiness') {
        return { brand: null, projects: { total: 0, approved: 0 }, accounts: [], meta: null, ad_settings: null, writer: { enabled: false }, rules: { total: 0, enabled: 0 }, automatic_rule_checks: false } satisfies Readiness;
      }
    }
    return view(action, payload);
  }) as typeof api.view;
}

export const home: Lane = { name: 'home' };
/** Runs after every lane has added its rows, so a quiet or a first day really is one. */
export const homeLast: Lane = {
  name: 'home-last',
  enrich: (data) => {
    if (state === 'quiet') {
      data.tasks = [];
      data.publications = data.publications.map((p) => ({ ...p, hold_reason: null, hold_detail: null, bundle_error: null, status: p.hold_reason ? 'cancelled' : p.status }));
    }
    if (state === 'first') Object.assign(data, { content: [], campaigns: [], tasks: [], publications: [], execution: [], projects: [], assets: [], links: [] });
    if (state === 'bare') {
      data.links = [];
      data.content = data.content.map((c) => ({ ...c, organic_platforms: [], placements: [] }));
      data.execution = data.execution.map((e) => ({ ...e, snapshot: { ...e.snapshot, files: [] } }));
    }
    if (state === 'empty') {
      data.content = data.content.map((c) => ({ ...c, target_publish_at: null }));
      data.publications = [];
      data.execution = [];
    }
    if (state === 'many') {
      data.projects = [...data.projects, ...['حي الزهور', 'شرفات النسيم', 'دار السلام', 'مجمع الربيع', 'واجهة البحر'].map((project_name, i) => ({ id: uuid(900 + i), project_name }))];
    }
  },
};
