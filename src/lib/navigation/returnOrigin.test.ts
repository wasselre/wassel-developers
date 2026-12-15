import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyVisit,
  isRecordPagePath,
  isSafeReturnPath,
  modelHomePath,
  pageKey,
  previousPageFor,
  readReturnAddress,
  recordVisit,
  resetPageTrailForTests,
  withReturnTo,
  type TrailEntry,
} from './returnOrigin';

const visit = (...urls: string[]) => {
  for (const url of urls) {
    const [pathname, query] = url.split('?');
    recordVisit(pathname!, query ? `?${query}` : '');
  }
};
const urls = (t: TrailEntry[]) => t.map((e) => e.url);

describe('page trail', () => {
  beforeEach(() => resetPageTrailForTests());

  it('groups a record with its tabs, sub-pages and advanced view', () => {
    expect(isRecordPagePath('/model/clients/abc')).toBe(true);
    expect(isRecordPagePath('/model/clients')).toBe(false);
    expect(isRecordPagePath('/model/chats/abc')).toBe(false);
    expect(pageKey('/model/clients/abc/projects')).toBe('/model/clients/abc');
    expect(pageKey('/model/chats/abc')).toBe('/model/chats');
    expect(pageKey('/sales-workspace/whatsapp/abc')).toBe('/sales-workspace/whatsapp');
    expect(pageKey('/whatsapp-workspace/inbox/abc')).toBe('/whatsapp-workspace/inbox');
    expect(pageKey('/sales-workspace/clients/')).toBe('/sales-workspace/clients');
  });

  it('returns a client opened from the Sales workspace to that workspace view', () => {
    visit('/sales-workspace/clients', '/model/clients/a');
    expect(previousPageFor('/model/clients/a')).toBe('/sales-workspace/clients');
  });

  it('knows the previous page during render, before the visit is recorded', () => {
    visit('/sales-workspace/clients');
    expect(previousPageFor('/model/clients/a')).toBe('/sales-workspace/clients');
  });

  it('returns a follow-up to the client page it was opened from, then the client to the workspace', () => {
    visit('/sales-workspace/clients', '/model/clients/a?tab=profile', '/model/followups/f');
    expect(previousPageFor('/model/followups/f')).toBe('/model/clients/a?tab=profile');
    visit('/model/clients/a?tab=profile');
    expect(previousPageFor('/model/clients/a')).toBe('/sales-workspace/clients');
  });

  it('keeps the latest query of a page so filters and tabs survive', () => {
    visit('/projects-inventory/units?project=p1', '/projects-inventory/units?project=p1&status=free', '/model/units/u');
    expect(previousPageFor('/model/units/u')).toBe('/projects-inventory/units?project=p1&status=free');
  });

  it('does not step through tabs or the advanced view of the same record', () => {
    visit('/sales-workspace/clients', '/model/clients/a', '/model/clients/a?tab=activity', '/model/clients/a?generic=1');
    expect(previousPageFor('/model/clients/a', '?generic=1')).toBe('/sales-workspace/clients');
  });

  it('treats prev/next between records of one model as the same step', () => {
    visit('/model/followups', '/model/followups/f1', '/model/followups/f2', '/model/followups/f3');
    expect(previousPageFor('/model/followups/f3')).toBe('/model/followups');
  });

  it('never returns to an abandoned new-record form', () => {
    visit('/sales-workspace/clients', '/model/clients/new', '/model/clients/c9');
    expect(previousPageFor('/model/clients/c9')).toBe('/sales-workspace/clients');
  });

  it('replaces the current step on a redirect', () => {
    let t = applyVisit([], '/sales-workspace/work-queue');
    t = applyVisit(t, '/model/all_projects/p');
    t = applyVisit(t, '/projects-inventory/projects', '?detail=p', true);
    expect(urls(t)).toEqual(['/sales-workspace/work-queue', '/projects-inventory/projects?detail=p']);
  });

  it('drops later steps when the user returns to an earlier page', () => {
    visit('/sales-workspace/clients', '/model/clients/a', '/model/followups/f', '/sales-workspace/clients');
    expect(previousPageFor('/sales-workspace/clients')).toBeNull();
  });

  it('has no previous page in a fresh tab', () => {
    expect(previousPageFor('/model/clients/a')).toBeNull();
  });

  it('never records public or sign-in pages', () => {
    for (const path of ['/login', '/auth/reset-password', '/share/t', '/brokers/t', '/v/t/units', '/rate/t']) {
      visit(path);
    }
    expect(previousPageFor('/model/clients/a')).toBeNull();
  });

  it('caps the trail length', () => {
    let t: TrailEntry[] = [];
    for (let i = 0; i < 50; i++) t = applyVisit(t, `/page-${i}`);
    expect(t).toHaveLength(30);
    expect(t[29]!.url).toBe('/page-49');
  });
});

describe('explicit return address', () => {
  it('reads the query and both older state shapes', () => {
    expect(readReturnAddress('?returnTo=%2Fsales%2Fmy-tasks', null)).toBe('/sales/my-tasks');
    expect(readReturnAddress('', { backTo: '/model/all_projects/p?tab=units' })).toBe('/model/all_projects/p?tab=units');
    expect(readReturnAddress('', { nav: { from: '/projects-inventory/projects' } })).toBe('/projects-inventory/projects');
    expect(readReturnAddress('', null)).toBeNull();
  });

  it('rejects addresses that leave the app', () => {
    for (const bad of ['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)', '']) {
      expect(isSafeReturnPath(bad)).toBe(false);
      expect(readReturnAddress(`?returnTo=${encodeURIComponent(bad)}`, { backTo: bad })).toBeNull();
    }
  });

  it('writes one query parameter and keeps the path query', () => {
    expect(withReturnTo('/model/followups/f', '/sales-workspace/work-queue'))
      .toBe('/model/followups/f?returnTo=%2Fsales-workspace%2Fwork-queue');
    const written = withReturnTo('/model/followups/f?stage=confirm', '/model/clients/a?tab=profile');
    const [, query] = written.split('?');
    expect(readReturnAddress(`?${query}`, null)).toBe('/model/clients/a?tab=profile');
    expect(new URLSearchParams(query).get('stage')).toBe('confirm');
  });
});

describe('model workspace homes', () => {
  const all = () => true;
  const none = () => false;

  it('uses the workspace section that lists the model when the user can open it', () => {
    expect(modelHomePath('clients', all)).toBe('/sales-workspace/clients');
    expect(modelHomePath('followups', all)).toBe('/sales-workspace/work-queue');
    expect(modelHomePath('appointments', all)).toBe('/sales-workspace/work-queue');
    expect(modelHomePath('phone_calls', all)).toBe('/sales-workspace/dashboard');
    expect(modelHomePath('all_projects', all)).toBe('/projects-inventory/projects');
    expect(modelHomePath('units', all)).toBe('/projects-inventory/units');
  });

  it('falls back to the model list without access to every page involved', () => {
    expect(modelHomePath('clients', none)).toBe('/model/clients');
    expect(modelHomePath('clients', (page) => page === 'sales_workspace')).toBe('/model/clients');
    expect(modelHomePath('units', (page) => page === 'pi_portfolio')).toBe('/model/units');
  });

  it('keeps models without a workspace section on their own list', () => {
    expect(modelHomePath('our_projects', all)).toBe('/model/our_projects');
    expect(modelHomePath('chat_templates', all)).toBe('/model/chat_templates');
    expect(modelHomePath(undefined, all)).toBe('/');
  });
});
