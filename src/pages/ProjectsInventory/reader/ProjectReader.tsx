import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { DataList, type DataColumn } from '@/components/ui/standard/DataList';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { FileAdder } from '@/components/ui/standard/FileAdder';
import { Num } from '@/components/ui/standard/Num';
import { formatDate } from '@/components/ui/standard/dates';
import { money } from '@/components/ui/standard/format';
import type { StandardLanguage } from '@/components/ui/standard/language';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { applyRules, blockingFlags, type ExistingUnitFull } from '@/lib/reader/apply';
import { saveReading, savableRows, undoRun } from '@/lib/reader/confirm';
import { listRuns, projectRules, readDraft, readerAccess, saveProjectRules, setReaderEnabled, type ReaderAccess, type ReaderRun } from '@/lib/reader/data';
import { DEFAULT_RULES, type ReaderRules } from '@/lib/reader/rules';
import type { ReaderFileState, ReaderRow, RowField, RowValues } from '@/lib/reader/rows';
import { readFiles } from '@/lib/reader/run';
import { ReaderSettings } from './ReaderSettings';
import { RowEditor } from './RowEditor';
import { BulkSet } from './BulkSet';
import { ImportMapping } from './ImportMapping';
import { guessMapping, type Grid, type SheetMapping } from '@/lib/reader/sheet';
import { takeFiles, type ReaderMode } from '@/lib/reader/handoff';
import { forgetFile, forgetProjectFiles, keepFile, keptFile } from '@/lib/reader/localStore';
import { combineReading, keepDecisions, resumePlan, rowFiles, withoutFile } from '@/lib/reader/resume';
import { draftWriter } from '@/lib/reader/draftQueue';
import { forgetPauses, keepPauseSnapshot, restoreReview } from '@/lib/reader/pauseCheckpoint';
import { readerText } from './readerText';
import './reader.css';

const ACCEPT = '.pdf,.xlsx,.xls,.csv,.jpg,.jpeg,.png,.webp,.dwg,.dxf,.ifc';

type TableRow = { id: string; row: ReaderRow; state: 'new' | 'update' | 'same' | 'decide' | 'skipped' } & Record<string, unknown>;

/**
 * The project reader (Projects & Inventory V1): upload a price list, plans, a brochure or a picture;
 * the units read fill one review table as pages finish; open a row to correct it and see where it
 * was read; save what is ready through the app's own unit save, and undo a saved reading.
 */
export function ProjectReader({ projectId, language }: { projectId: string; language: StandardLanguage }) {
  const t = readerText(language);
  const ar = language === 'ar';
  const records = useAppStore((s) => s.records);
  const models = useAppStore((s) => s.models);
  const [access, setAccess] = useState<ReaderAccess | null>(null);
  const [rules, setRules] = useState<ReaderRules>(DEFAULT_RULES);
  const [files, setFilesState] = useState<ReaderFileState[]>([]);
  // The file list as it stands now: two readings never write an older copy of it over a newer one (known gap 3).
  const filesRef = useRef<ReaderFileState[]>([]);
  const setFiles = (next: ReaderFileState[] | ((list: ReaderFileState[]) => ReaderFileState[])): void => {
    filesRef.current = typeof next === 'function' ? next(filesRef.current) : next;
    setFilesState(filesRef.current);
  };
  const [read, setRead] = useState<ReaderRow[]>([]);
  const [pictures, setPictures] = useState<Map<string, Blob>>(new Map());
  const [running, setRunning] = useState(false);
  const [stopped, setStopped] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [bulk, setBulk] = useState<'kind' | 'building' | null>(null);
  const [undoing, setUndoing] = useState<ReaderRun | null>(null);
  const [removing, setRemoving] = useState<ReaderFileState | null>(null);
  /** Files a refresh cut off, to read again from this browser's copy (owner, 17 Nov). */
  const [resumeNames, setResumeNames] = useState<string[]>([]);
  /** Files to continue whose copy this browser does not have; they must be added again. */
  const [missing, setMissing] = useState<Set<string>>(new Set());
  const [mapRequest, setMapRequest] = useState<{ fileName: string; sheets: Record<string, Grid>; guess: SheetMapping; resolve: (m: SheetMapping | null) => void } | null>(null);
  const [saving, setSaving] = useState<{ done: number; total: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const [runs, setRuns] = useState<ReaderRun[]>([]);
  const abort = useRef<AbortController | null>(null);
  /** The review as it stands now, for a reading's callbacks and handlers that outlive the render they came from. */
  const readRef = useRef<ReaderRow[]>([]);
  /** Whose pauses this browser keeps: the signed-in person, so another account never inherits them. */
  const person = (): string => useAppStore.getState().currentUserId ?? 'signed-out';
  const commitRead = (next: ReaderRow[]): void => { readRef.current = next; setRead(next); };

  const modelId = useMemo(() => models.find((m) => m.name === 'units')?.id ?? null, [models]);
  const existing: ExistingUnitFull[] = useMemo(() => (modelId ? records[modelId] ?? [] : [])
    .filter((r) => r.data.project_id === projectId)
    .map((r) => ({ id: r.id, code: r.data.developer_unit_code != null ? String(r.data.developer_unit_code) : r.data.unit_number != null ? String(r.data.unit_number) : null,
      building: r.data.building_number != null ? String(r.data.building_number) : null, data: r.data })), [records, modelId, projectId]);
  // People who may import inventory add sold or reserved units with that status (owner, 17 Nov).
  const canImportStatus = useHas('inventory', 'inventory.import');
  const rows = useMemo(() => applyRules(read, rules, existing, { importStatus: canImportStatus }), [read, rules, existing, canImportStatus]);

  const fail = useCallback((err: unknown) => {
    setFailure((f) => ({ message: err instanceof Error ? err.message : String(err), attempt: (f?.attempt ?? 0) + 1 }));
  }, []);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const [a, r, draft, history] = await Promise.all([readerAccess(), projectRules(projectId), readDraft(projectId), listRuns(projectId).catch(() => [])]);
        if (!live) return;
        setAccess(a);
        setRules(r);
        setRuns(history);
        // A pause known in this browser outranks a server draft its save has not reached yet (none, empty or older).
        const review = restoreReview(person(), projectId, draft);
        if (review) {
          readRef.current = review.rows;
          setRead(review.rows);
          // A reading interrupted by leaving the page comes back as stopped, never as still reading (release review r1, RV-3).
          const restored = review.files.map((f) => (f.status === 'reading' || f.status === 'waiting' ? { ...f, status: 'stopped' as const } : f));
          setFiles(restored);
          setNotice(t.draftRestored);
          // A reading cut off by a refresh continues at once; one the hourly limit paused, once its time has come (owner, 17 Nov).
          setResumeNames(resumePlan(restored, Date.now()).now);
        }
      } catch (err) {
        if (live) fail(err);
      }
    })();
    // Leaving the tab stops the reading and the files waiting their turn (business review of the gaps, S1).
    return () => { live = false; stopGen.current += 1; abort.current?.abort(); };
  }, [projectId, fail, t.draftRestored]);

  // A reading in progress is kept on the server, so a long file's work survives leaving the page.
  const lastSaved = useRef(0);
  /** Every write and clear of the kept draft, in order; a clear makes earlier writes stale (release recheck 2). */
  const drafts = useMemo(() => draftWriter(projectId), [projectId]);
  const keepDraft = useCallback((nextFiles: ReaderFileState[], nextRows: ReaderRow[], force = false) => {
    // Before the throttle and synchronously: a known pause and the review around it survive any refresh.
    keepPauseSnapshot(person(), projectId, nextFiles, nextRows);
    const now = Date.now();
    if (!force && now - lastSaved.current < 4000) return;
    lastSaved.current = now;
    void drafts.save(nextFiles, nextRows);
  }, [drafts]);

  /** `resume` continues files already in the review: nothing they gave before is dropped. */
  // Files added while a reading runs wait their turn, so the first file is never left part-read (known gap 3).
  const queue = useRef<Promise<void>>(Promise.resolve());
  const queued = useRef(0);
  const stopGen = useRef(0);
  const start = (added: File[], mode: ReaderMode = 'ai', resume = false): Promise<void> => {
    const gen = stopGen.current;
    const names = new Set(added.map((f) => f.name));
    // Kept in this browser as soon as it is added, so a refresh while it waits keeps it (M3); messages clear only when
    // nothing is running, so the first file's error or pause notice stays while others wait (M2).
    for (const f of added) void keepFile(projectId, f, mode);
    if (queued.current === 0) { setFailure(null); setStopped(null); setNotice(null); }
    if (queued.current > 0) {
      setFiles((list) => [...list.filter((f) => !names.has(f.name)), ...added.map((f): ReaderFileState => ({ name: f.name, kind: /\.(xlsx|xls|csv)$/i.test(f.name) ? 'sheet' : /\.(jpe?g|png|webp)$/i.test(f.name) ? 'image' : /\.(dwg|dxf|ifc)$/i.test(f.name) ? 'unread' : 'pdf', pages: 0, done: 0, aiPages: 0, failed: [], status: 'waiting' }))]);
    }
    queued.current += 1;
    setRunning(true);
    const job = queue.current.then(async () => {
      if (gen !== stopGen.current) {
        setFiles((list) => list.map((f) => (names.has(f.name) && f.status === 'waiting' ? { ...f, status: 'stopped' } : f)));
        return;
      }
      await runReading(added, mode, resume);
    }).finally(() => {
      queued.current -= 1;
      if (queued.current === 0) setRunning(false);
    });
    queue.current = job.catch(() => undefined);
    return job;
  };

  const runReading = async (added: File[], mode: ReaderMode = 'ai', resume = false): Promise<void> => {
    setRunning(true);
    const controller = new AbortController();
    abort.current = controller;
    // Files added later join the list; the ones read before stay (owner, 17 Nov). A file added again replaces
    // its earlier entry and rows, so it is listed once (business review J2-6, UI review UI-N7).
    const again = new Set(added.map((f) => f.name));
    // The new reading is folded into the whole review, so a unit other files gave is never listed twice (review Q-1).
    // Merged from the review as it stood when the reading began; the person's later corrections are laid back on top.
    const held = readRef.current;
    setMissing((m) => new Set([...m].filter((n) => !again.has(n))));
    forgetPauses(person(), projectId, [...again]);
    const others = (): ReaderFileState[] => filesRef.current.filter((f) => !again.has(f.name));
    try {
      const result = await readFiles({
        projectId, files: added, ar, signal: controller.signal,
        importMapping: mode === 'import'
          ? (fileName, sheets) => new Promise<SheetMapping | null>((resolve) => setMapRequest({ fileName, sheets, guess: guessMapping(sheets), resolve }))
          : undefined,
        onProgress: (p) => {
          setFiles([...others(), ...p.files]);
          const nextRows = keepDecisions(combineReading(held, p.rows, again, resume, rules.taxRate), readRef.current);
          commitRead(nextRows);
          if (p.stopped) setStopped(p.stopped);
          keepDraft(filesRef.current, nextRows);
        },
      });
      setPictures((old) => new Map([...old, ...result.pictures]));
      setFiles([...others(), ...result.files]);
      const finalRows = keepDecisions(combineReading(held, result.rows, again, resume, rules.taxRate), readRef.current);
      commitRead(finalRows);
      if (result.stopped) setStopped(result.stopped);
      keepDraft(filesRef.current, finalRows, true);
    } catch (err) {
      if (!controller.signal.aborted) fail(err);
      else {
        setStopped(t.stopped);
        // The files still reading when stopped say so (UI review r1, UI-5).
        setFiles((list) => list.map((f) => (f.status === 'reading' || f.status === 'waiting' ? { ...f, status: 'stopped' } : f)));
      }
    }
  };

  // Files chosen while adding the project start reading as soon as the tab knows the reader's access.
  const handed = useRef(false);
  useEffect(() => {
    if (!access || handed.current) return;
    handed.current = true;
    const h = takeFiles(projectId);
    if (h?.files.length) void start(h.files, h.mode);
    // start reads the latest state through its own setters; running it once per opening is the intent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [access, projectId]);

  // Runs after the render that restored the draft, so the reading continues from the restored table.
  useEffect(() => {
    if (!resumeNames.length || running || saving) return;
    const names = resumeNames;
    setResumeNames([]);
    void (async () => {
      const found = await Promise.all(names.map((n) => keptFile(projectId, n)));
      const absent = names.filter((_, i) => !found[i]);
      if (absent.length) setMissing((m) => new Set([...m, ...absent]));
      const kept = found.filter((k): k is NonNullable<typeof k> => !!k);
      if (!kept.length) return;
      setNotice(t.resuming(kept.length));
      const ai = kept.filter((k) => k.mode === 'ai').map((k) => k.file);
      const imported = kept.filter((k) => k.mode === 'import').map((k) => k.file);
      if (ai.length) await start(ai, 'ai', true);
      for (const f of imported) await start([f], 'import', true);
    })();
    // start reads the restored table through this render; running once per restore is the intent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumeNames, running, saving]);

  // A file the hourly limit paused continues by itself at the server's retry time, while the page is open.
  useEffect(() => {
    if (running) return;
    const later = resumePlan(files, Date.now()).later.filter((l) => !missing.has(l.name));
    if (!later.length) return;
    const next = Math.min(...later.map((l) => l.at));
    const timer = window.setTimeout(() => setResumeNames(later.filter((l) => l.at <= next + 1000).map((l) => l.name)), Math.max(0, next - Date.now()));
    return () => window.clearTimeout(timer);
  }, [files, running, missing]);

  // Leaving while a file is reading asks first; the reading would continue on return, but only from this browser.
  useEffect(() => {
    if (!running) return;
    const warn = (e: BeforeUnloadEvent): void => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [running]);

  const updateRow = (key: string, edits: Partial<RowValues>, include: boolean, decided: RowField[] = [], pickedFrom?: ReaderRow['alternatives']): void => {
    // A pick counts only for the list it was made on; it settles a field a later file had reopened (business review r4, 4).
    const same = (a: readonly { value: unknown }[] | undefined, b: readonly { value: unknown }[] | undefined): boolean =>
      JSON.stringify((a ?? []).map((x) => String(x.value)).sort()) === JSON.stringify((b ?? []).map((x) => String(x.value)).sort());
    const next = readRef.current.map((r) => {
      if (r.key !== key) return r;
      // pickedFrom holds, per field, the list as it was when the person picked or typed there.
      const moved = (f: RowField): boolean => !same(pickedFrom?.[f], r.alternatives?.[f]);
      const kept = decided.filter((f) => !moved(f));
      const reopened = new Set((r.reopened ?? []).filter((f) => !kept.includes(f)));
      for (const f of Object.keys(r.alternatives ?? {}) as RowField[]) {
        // Picked or typed on a list a running reading has changed since: asked again (business review r5, S1).
        if (moved(f) && (f in edits || decided.includes(f))) reopened.add(f);
        // A value typed over a reopened field, on the list as it stands, is the person's decision (r5, M1).
        else if (reopened.has(f) && f in edits && edits[f] !== r.edits[f]) reopened.delete(f);
      }
      return { ...r, edits, include, decided: kept, reopened: [...reopened] };
    });
    commitRead(next);
    keepDraft(filesRef.current, next, true);
  };

  // One value for many rows at once, so a 468-row list is not set row by row (business review r1, BW-3).
  const setForSelected = (field: 'kind' | 'building', value: string | null): void => {
    const keys = new Set(selected);
    const next = readRef.current.map((r) => (keys.has(r.key) ? { ...r, edits: value === (r.values[field] ?? null) ? omit(r.edits, field) : { ...r.edits, [field]: value } } : r));
    commitRead(next);
    keepDraft(filesRef.current, next, true);
  };

  const ready = savableRows(rows);
  const save = async (): Promise<void> => {
    setFailure(null);
    setSaving({ done: 0, total: ready.length });
    try {
      const outcome = await saveReading({ projectId, rows, files: files.map((f) => ({ name: f.name })), onProgress: (done, total) => setSaving({ done, total }) });
      if (outcome.failedAt !== null) fail(new Error(t.saveFailed(outcome.failedAt, outcome.reason ?? '')));
      else setNotice(t.saved(outcome.added, outcome.updated));
      const savedRows = ready.slice(0, outcome.added + outcome.updated);
      const savedKeys = new Set(savedRows.map((r) => r.key));
      const left = readRef.current.filter((r) => !savedKeys.has(r.key));
      // The file card then says how many units were saved, not that the file had none (Codex smoke, 17 Nov).
      const filesAfter = files.map((f) => {
        const n = savedRows.filter((r) => rowFiles(r).includes(f.name)).length;
        return n ? { ...f, saved: (f.saved ?? 0) + n } : f;
      });
      setFiles(filesAfter);
      commitRead(left);
      if (left.length) keepDraft(filesAfter, left, true);
      else { forgetPauses(person(), projectId); await drafts.clear(); }
      setRuns(await listRuns(projectId));
    } catch (err) {
      fail(err);
    } finally {
      setSaving(null);
    }
  };

  const undo = async (run: ReaderRun): Promise<void> => {
    try {
      const result = await undoRun(run);
      if (!result.done) fail(new Error(result.refused.length ? t.undoRefused(result.refused.length) : t.undoBlocked(result.changedSince.length)));
      else setNotice(t.undone);
      setRuns(await listRuns(projectId));
    } catch (err) {
      fail(err);
    }
  };

  const saveSettings = async (next: ReaderRules, enabled: boolean): Promise<void> => {
    await saveProjectRules(projectId, next);
    if (access && enabled !== access.is_enabled) await setReaderEnabled(enabled);
    setRules(next);
    setAccess(await readerAccess());
    setNotice(t.settingsSaved);
  };

  const table: TableRow[] = rows.map((row) => {
    const v = { ...row.values, ...row.edits };
    const state = !row.include ? 'skipped' : blockingFlags(row).length ? 'decide' : !row.unitId ? 'new' : Object.keys(row.changes).some((k) => k !== 'status') ? 'update' : 'same';
    return { id: row.key, row, state, ...v };
  });
  const tone = { new: 'success', update: 'sand', same: 'quiet', decide: 'danger', skipped: 'quiet' } as const;
  const columns: DataColumn<TableRow>[] = [
    { key: 'code', label: t.columns.code, kind: 'text', primary: true, phone: 'title',
      render: (r) => <>{r.code ?? '—'}{r.row.calculated.includes('code') && !('code' in r.row.edits) && <span className="reader__calc">{t.calculated}</span>}</> },
    { key: 'state', label: t.columns.state, kind: 'status', phone: 'chip', value: (r) => ({ label: t.rowState[r.state], tone: tone[r.state] }) },
    { key: 'building', label: t.columns.building, kind: 'text', phone: 'fact' },
    { key: 'floor', label: t.columns.floor, kind: 'text', phone: 'fact',
      render: (r) => <>{r.floor ?? '—'}{r.row.calculated.includes('floor') && !('floor' in r.row.edits) && <span className="reader__calc">{t.calculated}</span>}</> },
    { key: 'model', label: t.columns.model, kind: 'text', phone: false },
    { key: 'kind', label: t.columns.kind, kind: 'text', phone: 'fact' },
    { key: 'area', label: t.columns.area, kind: 'number', phone: 'number' },
    { key: 'bedrooms', label: t.columns.bedrooms, kind: 'number', phone: false },
    { key: 'bathrooms', label: t.columns.bathrooms, kind: 'number', phone: false },
    { key: 'priceBeforeTax', label: t.columns.priceBeforeTax, kind: 'money', phone: 'number',
      render: (r) => (r.priceBeforeTax == null ? '—' : <><Num>{money(Number(r.priceBeforeTax), language)}</Num>{r.row.calculated.includes('priceBeforeTax') && <span className="reader__calc">{t.calculated}</span>}</>) },
    { key: 'priceWithTax', label: t.columns.priceWithTax, kind: 'money', phone: false,
      render: (r) => (r.priceWithTax == null ? '—' : <><Num>{money(Number(r.priceWithTax), language)}</Num>{r.row.calculated.includes('priceWithTax') && <span className="reader__calc">{t.calculated}</span>}</>) },
    { key: 'status', label: t.columns.status, kind: 'text', phone: false, value: (r) => (r.status ? t.status[r.status as string] : '—') },
  ];
  const opened = rows.find((r) => r.key === open) ?? null;
  const enabled = access?.is_enabled ?? false;

  return (
    <div className="reader">
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
      {notice && <p className="reader__note" role="status">{notice}</p>}
      <section className="reader__panel" aria-labelledby="reader-title">
        <div className="reader__row reader__row--between">
          <h3 id="reader-title">{t.tab}</h3>
          <Button tone="quiet" onClick={() => setSettingsOpen(true)} aria-haspopup="dialog">{t.settings}</Button>
        </div>
        <p className="reader__lead">{t.intro}</p>
        {access && !enabled && <p className="reader__note">{t.off} {access.can_manage ? t.offManager : t.offAsk}</p>}
        <h4 className="reader__group-label" id="reader-ai-title">{t.aiBoxTitle}</h4>
        <FileAdder onAdd={(f) => { void start(f); }} accept={ACCEPT} multiple hint={t.accepts} label={t.aiBoxTitle}
          disabledReason={running ? (files.some((f) => f.status === 'reading' && f.kind === 'pdf' && f.pages > 0) ? t.reading(files.reduce((s, f) => s + f.done, 0), files.reduce((s, f) => s + f.pages, 0)) : t.readingFile) : saving ? t.saving(saving.done, saving.total) : undefined} />
        <h4 className="reader__group-label" id="reader-import-title">{t.importFiles}</h4>
        <FileAdder onAdd={(f) => { void start(f, 'import'); }} accept=".xlsx,.xls,.csv" multiple={false} hint={t.importAccepts} label={t.importFiles}
          disabledReason={running ? t.readingFile : saving ? t.saving(saving.done, saving.total) : undefined} />
        {files.length > 0 && (
          <ul className="reader__files">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`} className="reader__file">
                <span className="reader__file-name" dir="auto">{f.name}</span>
                <StatusChip tone={f.status === 'failed' ? 'danger' : f.status === 'read' ? 'success' : f.status === 'partial' ? 'sand' : 'quiet'}>{t.fileStatus[f.status]}</StatusChip>
                {f.pages > 1 && <span className="reader__note"><Num>{`${f.done} / ${f.pages}`}</Num></span>}
                {f.aiPages > 0 && <span className="reader__note">{t.aiPages(f.aiPages)}</span>}
                {f.status === 'reading' && f.pages > 0 && (
                  <span className="reader__progress" aria-hidden="true"><span style={{ width: `${Math.round((f.done / f.pages) * 100)}%` }} /></span>
                )}
                {f.failed.map((x, j) => <p key={j} className="reader__problem">{x.page ? `${t.page(x.page)}: ` : ''}{x.message}</p>)}
                {!!f.pending && <p className="reader__note">{t.pendingPages(f.pending)}</p>}
                {!!f.pending && f.retryAt && !running && !missing.has(f.name) && Date.parse(f.retryAt) > Date.now() && (
                  <p className="reader__note">{t.resumesAt(new Date(f.retryAt).toLocaleTimeString(ar ? 'ar-SA-u-nu-latn' : 'en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Riyadh' }))}</p>
                )}
                {(missing.has(f.name) || (f.status === 'stopped' && !running)) && <p className="reader__note">{t.stoppedAddAgain}</p>}
                {!running && !saving && !missing.has(f.name) && resumePlan([f], Date.now()).manual.length > 0 && (
                  <Button tone="secondary" onClick={() => setResumeNames([f.name])}>{t.continueReading}</Button>
                )}
                {!!f.saved && <p className="reader__note">{t.savedFromFile(f.saved)}</p>}
                {!f.saved && f.status === 'read' && !f.pending && !missing.has(f.name) && f.kind !== 'unread' && !rows.some((r) => r.sources.row?.fileName === f.name || Object.values(r.sources).some((s) => s?.fileName === f.name)) && <p className="reader__note">{t.noUnitsInFile}</p>}
                {!running && !saving && (
                  <Button tone="quiet" aria-label={t.removeFile(f.name)} aria-haspopup="dialog" onClick={() => setRemoving(f)}>
                    {t.remove}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {running && <div className="reader__row"><Button tone="secondary" onClick={() => { stopGen.current += 1; abort.current?.abort(); }}>{t.stop}</Button></div>}
        {stopped && <p className="reader__problem" role="alert">{stopped}</p>}
      </section>

      <section className="reader__panel" aria-labelledby="reader-review-title">
        <h3 id="reader-review-title">{t.review}</h3>
        {rows.length > 0 && <p className="reader__lead">{t.reviewHint}</p>}
        {rows.length > 0 && <p className="reader__note">{t.draftNote}</p>}
        {table.length > 1 && selected.length < table.length && (
          <div className="reader__row">
            <Button tone="quiet" onClick={() => setSelected(table.map((r) => r.id))}>{t.selectAll(table.length)}</Button>
          </div>
        )}
        <DataList<TableRow>
          rows={table}
          columns={columns}
          onOpen={(r) => setOpen(r.id)}
          selectedKeys={selected}
          onSelectionChange={setSelected}
          selectionActions={running || saving ? [] : [
            { key: 'kind', label: t.setKind, tone: 'secondary', onClick: () => setBulk('kind') },
            { key: 'building', label: t.setBuilding, tone: 'secondary', onClick: () => setBulk('building') },
          ]}
          empty={{ text: t.empty }}
          quietRow={(r) => r.state === 'skipped' || r.state === 'same'}
        />
        {(rows.length > 0 || files.length > 0) && (
          <div className="reader__row">
            <Button tone="main" disabled={!ready.length || running || !!saving} onClick={() => { void save(); }}>
              {saving ? t.saving(saving.done, saving.total) : ready.length ? t.save(ready.length) : t.saveNone}
            </Button>
            <Button tone="quiet" disabled={running || !!saving} onClick={() => setDiscardOpen(true)} aria-haspopup="dialog">{t.discard}</Button>
          </div>
        )}
      </section>

      <section className="reader__panel" aria-labelledby="reader-runs-title">
        <h3 id="reader-runs-title">{t.history}</h3>
        {runs.length === 0 ? <p className="reader__note">{t.noRuns}</p> : (
          <ul className="reader__runs">
            {runs.map((run) => {
              const addedCount = run.changes.filter((c) => c.action === 'insert').length;
              return (
                <li key={run.id} className="reader__run">
                  <span>
                    <Num>{formatDate(run.created_at.slice(0, 10), new Date(), language)}</Num> · {run.files.map((f) => f.name).join('، ')} · {t.runLine(addedCount, run.changes.length - addedCount)}
                  </span>
                  {run.undone_at ? <StatusChip tone="quiet">{t.undone}</StatusChip> : <Button tone="quiet" onClick={() => setUndoing(run)} aria-haspopup="dialog">{t.undo}</Button>}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {mapRequest && (
        <ImportMapping key={mapRequest.fileName} request={mapRequest} t={t}
          onDone={(m) => { const req = mapRequest; setMapRequest(null); req.resolve(m); }} />
      )}
      <RowEditor key={opened?.key ?? 'closed'} row={opened} pictures={pictures} t={t} language={language} onClose={() => setOpen(null)} onSave={updateRow} />
      <ReaderSettings open={settingsOpen} onClose={() => setSettingsOpen(false)} t={t} rules={rules} enabled={enabled} canManage={!!access?.can_manage} onSave={saveSettings} />
      <ConfirmAction open={!!undoing} onClose={() => setUndoing(null)} title={t.undoConfirm} consequence={t.undoConsequence} actionLabel={t.undoConfirm}
        onConfirm={async () => { if (undoing) await undo(undoing); setUndoing(null); }} />
      <BulkSet field={bulk} count={selected.length} t={t} onClose={() => setBulk(null)}
        onSave={(field, value) => { setForSelected(field, value); setBulk(null); }} />
      <ConfirmAction open={!!removing} onClose={() => setRemoving(null)} title={removing ? t.removeFile(removing.name) : ''}
        consequence={t.removeConsequence(read.filter((r) => r.sources.row?.fileName === removing?.name).length)} actionLabel={t.removeFileAction}
        onConfirm={() => {
          if (!removing) return;
          const next = files.filter((x) => x !== removing);
          // Its rows go, and the values it gave leave the other rows' options (known gap 2).
          const rowsLeft = withoutFile(read, removing.name);
          setFiles(next); commitRead(rowsLeft); keepDraft(next, rowsLeft, true); void forgetFile(projectId, removing.name); forgetPauses(person(), projectId, [removing.name]); setRemoving(null);
        }} />
      <ConfirmAction open={discardOpen} onClose={() => setDiscardOpen(false)} title={t.discard} consequence={t.discardConfirm} actionLabel={t.discard}
        onConfirm={async () => { setNotice(null); commitRead([]); setFiles([]); setPictures(new Map()); forgetPauses(person(), projectId); await drafts.clear(); void forgetProjectFiles(projectId); setDiscardOpen(false); }} />
    </div>
  );
}

function omit<T extends object>(o: T, key: keyof T): T {
  const copy = { ...o };
  delete copy[key];
  return copy;
}
