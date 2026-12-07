import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { sectionsUnder, useSectionPlacement, useSidebarMenus, type SidebarSections } from './sectionPlacement';
import { WorkspaceSectionBar, type WorkspaceTab } from './WorkspaceFrame';

const TABS: WorkspaceTab[] = [
  { key: 'today', label: 'Today', href: '/property-management/today' },
  { key: 'people', label: 'People', href: '/property-management/people?tab=all' },
];

describe('sectionsUnder', () => {
  const sections: SidebarSections = { owner: Symbol('t'), label: 'PM', tabs: TABS, active: 'today' };

  it('belongs under the row every section lives under', () => {
    expect(sectionsUnder(sections, '/property-management')).toBe(sections);
    expect(sectionsUnder(sections, '/property-management/')).toBe(sections);
  });

  it('never belongs under Home, another workspace or a row only one section lives under', () => {
    expect(sectionsUnder(sections, '/')).toBeNull();
    expect(sectionsUnder(sections, '/property')).toBeNull();
    expect(sectionsUnder(sections, '/property-management/today')).toBeNull();
    expect(sectionsUnder(null, '/property-management')).toBeNull();
  });
});

// The test runner has no DOM, and a server render reads the store's first state, so the side-menu placement itself
// (bar hidden, sections listed under the workspace, restored when switched back) was checked in the shell preview.
describe('WorkspaceSectionBar placement', () => {
  it('draws the bar on the page by default', () => {
    const html = renderToStaticMarkup(<MemoryRouter><WorkspaceSectionBar label="PM" tabs={TABS} active="today" /></MemoryRouter>);
    expect(html).toContain('shell-tabs__nav');
  });
});

describe('clearSections', () => {
  it('clears only the sections the same bar handed in', () => {
    const mine = Symbol('mine');
    const newer: SidebarSections = { owner: Symbol('newer'), label: 'PM', tabs: TABS, active: 'today' };
    useSectionPlacement.getState().showSections(newer);
    useSectionPlacement.getState().clearSections(mine);
    expect(useSectionPlacement.getState().sections).toBe(newer);
    useSectionPlacement.getState().clearSections(newer.owner);
    expect(useSectionPlacement.getState().sections).toBeNull();
  });
});

describe('side-menu workspace folds', () => {
  const store = new Map<string, string>();
  beforeAll(() => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => { store.set(key, value); },
        removeItem: (key: string) => { store.delete(key); },
      },
    });
  });
  afterAll(() => { vi.unstubAllGlobals(); });
  const fold = { label: 'PM', tabs: TABS };

  it('keeps several folds open and closes one only when asked', () => {
    const menus = useSidebarMenus.getState();
    menus.loadFor('person-a');
    menus.toggle('pm', true);
    menus.toggle('hr', true);
    expect(useSidebarMenus.getState().open).toEqual(['pm', 'hr']);
    useSidebarMenus.getState().toggle('pm');
    expect(useSidebarMenus.getState().open).toEqual(['hr']);
  });

  it('remembers each person\'s folds and lists separately, without icons', () => {
    useSidebarMenus.getState().remember('pm', { ...fold, tabs: TABS.map((tab) => ({ ...tab, icon: (() => null) as never })) });
    useSidebarMenus.getState().loadFor('person-b');
    expect(useSidebarMenus.getState().open).toEqual([]);
    expect(useSidebarMenus.getState().remembered).toEqual({});
    useSidebarMenus.getState().loadFor('person-a');
    expect(useSidebarMenus.getState().open).toEqual(['hr']);
    expect(useSidebarMenus.getState().remembered.pm?.tabs.map((tab) => [tab.key, tab.href, tab.icon])).toEqual([
      ['today', '/property-management/today', undefined],
      ['people', '/property-management/people?tab=all', undefined],
    ]);
  });
});
