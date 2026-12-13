import { MemoryRouter } from 'react-router-dom';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanProfileSpec, type ProfileSample, type ProfileSpec } from '@/lib/studioWriter/core';
import type { ProfileRow, ProfileVersion } from '@/lib/studioWriter/client';

const app = vi.hoisted(() => ({ language: 'en', authUid: 'person' }));
const undo = vi.hoisted(() => ({ show: vi.fn() }));
vi.mock('@/stores/appStore', () => ({ useAppStore: Object.assign((pick: (state: typeof app) => unknown) => pick(app), { getState: () => app }) }));
vi.mock('@/lib/studioWriter/client', () => ({ useWriterApi: () => ({}), writerAttentionText: (text: string) => text }));
vi.mock('@/lib/studioDesigner/client', () => ({ useDesignerApi: () => ({}) }));
vi.mock('@/lib/supabase', () => ({ supabase: null }));
vi.mock('@/components/ui/standard/UndoProvider', () => ({ useOptionalUndo: () => undo }));
vi.mock('@/components/ui/standard/responsive', () => ({ useNarrowScreen: () => false }));
vi.mock('../../StudioWorkspace', () => ({
  useStudio: () => ({ ar: app.language === 'ar', text: (ar: string, en: string) => (app.language === 'ar' ? ar : en) }),
  Status: ({ children }: { children: string }) => <em>{children}</em>,
}));
const { ProfileEditor } = await import('./ProfileEditor');
const { ProfileTile } = await import('./ProfileTile');
const { SampleViewer } = await import('./SampleViewer');

const spec = cleanProfileSpec({
  name_ar: 'قائمة مزايا', name_en: 'Feature list', description_ar: 'وصف', description_en: 'When there is plenty to show.',
  job: { goals_suited: ['price', 'space'], goal_notes: [], default_cta: 'Book a visit' },
  design: { guide: 'G', pieces: [
    { key: 'headline', label_en: 'Headline', what: 'The idea.', count_min: 1, count_max: 1, words_max: 6, required: true },
    { key: 'features', label_en: 'Features', what: 'What it has.', count_min: 2, count_max: 3, words_max: 5, required: true }] },
  caption: { guide: 'C', lines_min: 1, lines_max: 4, chars_max: 400 },
});
const sample = (goal: ProfileSample['goal'], headline: string, issue?: string): ProfileSample => ({
  goal, purpose: 'paid', project_id: 'p', project_name: 'P', words: { headline, features: ['Three rooms'], caption: `${headline} caption` }, gap: '', fact_issues: issue ? [issue] : [], shape_issues: [], model: 'm', seconds: 1,
});
let renderer: ReactTestRenderer | undefined;
beforeEach(() => { app.language = 'en'; undo.show.mockClear(); });
afterEach(() => { if (renderer) act(() => renderer!.unmount()); renderer = undefined; });

describe('a profile’s fields', () => {
  let now: ProfileSpec;
  const edit = vi.fn((next: ProfileSpec) => { now = next; draw(); });
  const draw = (canEdit = true, revision = 'r1') => act(() => {
    const view = <ProfileEditor spec={now} mayEdit={canEdit} canEdit={canEdit} onEdit={edit} revision={revision} />;
    if (renderer) renderer.update(view); else renderer = create(view);
  });
  const named = (label: string) => renderer!.root.findAll((n) => n.type === 'button' && n.props['aria-label'] === label);
  beforeEach(() => { now = spec; edit.mockClear(); });

  it('lists the goals in their order and takes one away without moving the rest', () => {
    draw();
    const goals = () => renderer!.root.findByProps({ 'aria-label': 'Goals in order' }).findAllByProps({ className: 'wp-goals__name' }).map((n) => n.children.join(''));
    expect(goals()).toEqual(['The price', 'Space and units']);
    act(() => named('Remove The price')[0]!.props.onClick());
    expect(now.job.goals_suited).toEqual(['space']);
  });
  it('removes a piece, and the undo puts it back beside later edits', () => {
    draw();
    act(() => named('Remove the piece')[0]!.props.onClick());
    expect(now.design.pieces.map((p) => p.key)).toEqual(['features']);
    now = { ...now, name_en: 'Later name' }; draw();
    act(() => undo.show.mock.calls[0]![0].undo());
    expect(now.design.pieces.map((p) => p.key)).toEqual(['headline', 'features']);
    expect(now.name_en).toBe('Later name');
  });
  it('refuses that undo once another version is open or the person may no longer edit', () => {
    draw();
    act(() => named('Remove the piece')[0]!.props.onClick());
    const later = undo.show.mock.calls[0]![0].undo;
    draw(true, 'r2'); expect(later).toThrow();
    draw(false, 'r1'); expect(later).toThrow();
  });
  it('offers no removing, adding or typing to a person who only reads', () => {
    draw(false);
    expect(named('Remove the piece')).toHaveLength(0);
    expect(named('Remove The price')).toHaveLength(0);
    const text = JSON.stringify(renderer!.toJSON());
    expect(text).not.toContain('New piece');
    expect(renderer!.root.findAllByType('input').every((n) => n.props.readOnly)).toBe(true);
  });
});

describe('a profile’s samples', () => {
  const account = { account: { name: 'Company' }, named: true };
  const draw = (samples: ProfileSample[]) => act(() => { renderer = create(<SampleViewer samples={samples} pieces={spec.design.pieces} cta="Book a visit" account={account} emptyText="No sample yet" />, { createNodeMock: () => null }); });
  const shown = () => JSON.stringify(renderer!.toJSON());
  it('opens on the first sample with issues and says what they are', () => {
    draw([sample('price', 'One'), sample('space', 'Two', 'A wrong number')]);
    expect(shown()).toContain('A wrong number');
    expect(shown()).toContain('Two caption');
    expect(shown()).toContain('2 of 2');
    act(() => renderer!.root.findAll((n) => n.type === 'button' && n.props['aria-label'] === 'Previous sample')[0]!.props.onClick());
    expect(shown()).toContain('One caption');
    expect(shown()).not.toContain('A wrong number');
  });
  it('says there is none instead of drawing one', () => {
    draw([]);
    expect(shown()).toContain('No sample yet');
    expect(shown()).not.toContain('Words only');
  });
});

describe('a profile in the list', () => {
  const row: ProfileRow = { id: 'x', profile_no: 1, type_id: null, origin: 'starter', name_ar: 'قائمة مزايا', name_en: 'Feature list', status: 'approved', error: null, current_version: 1, approved_version: 1, sample_project_id: null, writer_model: 'm', updated_at: '' };
  const version = (samples: ProfileSample[]): ProfileVersion => ({ profile_id: 'x', version: 1, spec, source: 'ai', built_from: {}, samples, samples_status: 'done', samples_error: null, created_at: '' });
  const html = (samples: ProfileSample[]) => renderToStaticMarkup(<MemoryRouter><ProfileTile p={row} version={version(samples)} /></MemoryRouter>);
  it('shows its own sample with how many passed, or says there is none', () => {
    expect(html([sample('price', 'Bad one', 'Wrong'), sample('space', 'Good one')])).toContain('Good one');
    expect(html([sample('price', 'Bad one', 'Wrong'), sample('space', 'Good one')])).toContain('Samples: 1 of 2 passed');
    expect(html([])).toContain('No sample yet');
    expect(html([])).toContain('The price · Space and units');
  });
});
