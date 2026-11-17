/**
 * Development-only fixture of the real project reader screen under the AI hourly limit (owner, 17 Nov).
 * Serve with `npx vite --config vite.reader-fixture.config.ts --port <port> --strictPort` and open
 * `/reader-quota-preview.html?scenario=<pending|timer|midpage|legacy|edits|saved>&lang=<ar|en>`.
 * Units saved by the screen live in a synthetic units model in this browser (fixtureUnits.ts), so Save,
 * Undo, reopening and continuing after a save all run the screen's own code.
 * Each scenario is prepared by running the real reader (src/lib/reader/run.ts) over synthetic pictures
 * (a price-list "brochure" and six one-home plans) against a synthetic AI stand-in with a 5-call limit;
 * the draft and saved readings live in this browser's localStorage, kept files and paid answers in its
 * IndexedDB, exactly where the screen keeps them. Nothing reaches a database or provider.
 */
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ProjectReader } from '@/pages/ProjectsInventory/reader/ProjectReader';
import { readFiles } from '@/lib/reader/run';
import { keepFile } from '@/lib/reader/localStore';
// Straight from the stand-ins: the fixture plugin leaves this folder's own imports untouched.
import { readDraft, saveDraft } from './stubData';
import { saveReading, savableRows } from '@/lib/reader/confirm';
import { applyRules } from '@/lib/reader/apply';
import { DEFAULT_RULES } from '@/lib/reader/rules';
import { quota, setQuota } from './stubApi';
import { rowFiles } from '@/lib/reader/resume';
import { installFixtureUnits } from './fixtureUnits';
import '@/index.css';
import '@/lib/i18n';

if (!import.meta.env.DEV) throw new Error('Synthetic fixture is development-only');

const SCENARIOS = {
  pending: 'Hourly limit reached; pending files continue in 60 minutes',
  timer: 'Hourly limit reached; pending files continue by themselves in about 40 seconds',
  midpage: 'Limit hit between the two AI steps of plan-A102 (read done, room count not): only the room count is asked on resume',
  legacy: 'A draft saved by cde0cf34 (no pending count, no retry time): Continue button',
  edits: 'Like timer, with a corrected building on A101 and A102 left out: both survive the resume',
  saved: 'Two units saved through the real Save while the limit holds; it lifts in about 40 seconds and the reading continues without listing them as new',
} as const;
type Scenario = keyof typeof SCENARIOS;
const params = new URLSearchParams(location.search);
const scenario: Scenario = (params.get('scenario') as Scenario) in SCENARIOS ? (params.get('scenario') as Scenario) : 'pending';
const lang = params.get('lang') === 'en' ? 'en' : 'ar';
const SEED = `wd-reader-fixture:seed:${scenario}`;

async function picture(name: string, label: string): Promise<File> {
  const canvas = Object.assign(document.createElement('canvas'), { width: 900, height: 640 });
  const g = canvas.getContext('2d')!;
  g.fillStyle = 'white'; g.fillRect(0, 0, 900, 640);
  g.strokeStyle = 'black'; g.lineWidth = 6; g.strokeRect(40, 40, 820, 560);
  g.lineWidth = 3; g.strokeRect(40, 40, 400, 300); g.strokeRect(440, 40, 420, 300); g.strokeRect(40, 340, 260, 260);
  g.fillStyle = 'black'; g.font = '28px sans-serif'; g.fillText(`SYNTHETIC ${label}`, 320, 470);
  const blob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), 'image/png'));
  return new File([blob], name, { type: 'image/png', lastModified: 1_763_000_000_000 });
}

async function prepare(projectId: string): Promise<void> {
  const files = [await picture('brochure-prices.png', 'PRICE LIST'), ...(await Promise.all([1, 2, 3, 4, 5, 6].map((x) => picture(`plan-A10${x}.png`, `PLAN A10${x}`))))];
  for (const f of files) await keepFile(projectId, f, 'ai');
  const window = scenario === 'pending' ? 3_600_000 : 40_000;
  setQuota({ cap: scenario === 'midpage' ? 4 : 5, used: 0, windowMs: window, retryAt: null, calls: 0 });
  const result = await readFiles({ projectId, files, ar: lang === 'ar' });
  let { files: states, rows } = result;
  if (scenario === 'legacy') {
    // The shape cde0cf34 stored: progress at the end, no pending pages, no retry time.
    states = states.map((f) => { if (!f.pending) return f; const legacy = { ...f, done: f.pages }; delete legacy.pending; delete legacy.retryAt; return legacy; });
    setQuota({ cap: 99, used: 0, retryAt: null });
  }
  if (scenario === 'edits') rows = rows.map((r, i) => (i === 0 ? { ...r, edits: { ...r.edits, building: '7' } } : i === 1 ? { ...r, include: false } : r));
  if (scenario === 'saved') {
    // The screen's own save, into the fixture's local units model.
    const ready = savableRows(applyRules(rows, DEFAULT_RULES, [], { importStatus: true })).slice(0, 2);
    const outcome = await saveReading({ projectId, rows: ready, files: [{ name: files[0]!.name }] });
    const savedRows = ready.slice(0, outcome.added + outcome.updated);
    const savedKeys = new Set(savedRows.map((r) => r.key));
    states = states.map((f) => { const n = savedRows.filter((r) => rowFiles(r).includes(f.name)).length; return n ? { ...f, saved: n } : f; });
    rows = rows.filter((r) => !savedKeys.has(r.key));
  }
  await saveDraft(projectId, states, rows);
  setQuota({ calls: 0 });
}

function Toolbar({ projectId }: { projectId: string }) {
  const [q, setQ] = useState(quota());
  useEffect(() => { const on = (): void => setQ(quota()); window.addEventListener('fixture-quota', on); const t = setInterval(on, 1000); return () => { window.removeEventListener('fixture-quota', on); clearInterval(t); }; }, []);
  const link = (s: string, l: string): string => `?scenario=${s}&lang=${l}`;
  const lift = async (): Promise<void> => {
    setQuota({ used: 0, retryAt: null });
    const d = await readDraft(projectId);
    if (d) await saveDraft(projectId, d.files.map((f) => (f.retryAt ? { ...f, retryAt: new Date(Date.now() - 10_000).toISOString() } : f)), d.rows);
    location.reload();
  };
  return (
    <div dir="ltr" style={{ font: '13px system-ui', padding: 8, borderBottom: '1px dashed', display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
      <b>Synthetic fixture</b> · {SCENARIOS[scenario]} ·
      {(Object.keys(SCENARIOS) as Scenario[]).map((s) => <a key={s} href={link(s, lang)} style={{ fontWeight: s === scenario ? 700 : 400 }}>{s}</a>)}
      · <a href={link(scenario, lang === 'ar' ? 'en' : 'ar')}>{lang === 'ar' ? 'English' : 'العربية'}</a>
      · AI calls by the screen: <b data-testid="fixture-calls">{q.calls}</b> · limit {Math.min(q.used, q.cap)}/{q.cap}{q.retryAt ? ` until ${new Date(q.retryAt).toLocaleTimeString()}` : ''}
      · <button onClick={() => { void lift(); }}>Lift the limit now and reload</button>
      <button onClick={() => { localStorage.removeItem(SEED); location.reload(); }}>Reset scenario</button>
    </div>
  );
}

async function main(): Promise<void> {
  installFixtureUnits();
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  let projectId = localStorage.getItem(SEED);
  if (!projectId) {
    projectId = `fixture-${scenario}-${Date.now()}`;
    await prepare(projectId);
    localStorage.setItem(SEED, projectId);
  }
  createRoot(document.getElementById('root')!).render(
    <>
      <Toolbar projectId={projectId} />
      <main style={{ maxWidth: 1100, margin: '0 auto', padding: 12 }}><ProjectReader projectId={projectId} language={lang} /></main>
    </>,
  );
}
void main();
