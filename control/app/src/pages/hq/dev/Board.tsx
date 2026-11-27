// A workspace's process board: every process and subprocess as a box (a subprocess hangs under its parent), its
// status and whether a real operator confirmed it. Select one or more processes to open a ticket for them.
import { Plus, Ticket } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { loadProcesses, placeItems, saveProcess, type DevProcess, type DevWorkspace } from '../../../data/dev';
import type { HqSource } from '../../../data/hq';
import { useHqText } from '../../../hqI18n';
import { formatNumber } from '../../../i18n';
import { HqLink, type Navigate } from '../routes';
import { Busy, Empty, Loaded, Notice, mainButton, outlineButton, useLoad } from '../ui';
import Canvas, { type CanvasItem } from './Canvas';
import { ConfirmedChip, Field, PickOne, Section, StatusChip, inputClass, useRefusal, useT } from './devUi';

export default function Board({ source, workspace, navigate, onChanged }: { source: HqSource; workspace: DevWorkspace; navigate: Navigate; onChanged: () => void }) {
  const T = useT();
  const [state, reload, replace] = useLoad(() => loadProcesses(source, workspace.key), [source, workspace.key]);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  return (
    <Loaded state={state} onRetry={reload}>{(processes) => (
      <div className="space-y-5">
        <NewProcess source={source} workspace={workspace} processes={processes} onSaved={(saved) => { replace([...processes, saved]); onChanged(); }} />
        {processes.length === 0 ? (
          <Empty
            title={T('لا توجد إجراءات بعد', 'No processes yet')}
            hint={T('ابدأ بقائمة إجراءات العمل كما تجري في الواقع، بعيداً عن التطبيق. يمكن لـ Claude أن يكتبها عبر الاتصال.', 'Start with the business processes as they really run, without looking at the app. Claude can write them through the connection.')}
          />
        ) : (
          <>
            <SelectionBar selected={selected} processes={processes} workspace={workspace} navigate={navigate} onClear={() => setSelected(new Set())} />
            <ProcessCanvas source={source} processes={processes} selected={selected} onSelect={setSelected} navigate={navigate} onMoved={reload} />
            <ProcessList processes={processes} selected={selected} onSelect={setSelected} navigate={navigate} />
          </>
        )}
      </div>
    )}</Loaded>
  );
}

function SelectionBar({ selected, processes, workspace, navigate, onClear }: { selected: ReadonlySet<string>; processes: DevProcess[]; workspace: DevWorkspace; navigate: Navigate; onClear: () => void }) {
  const T = useT();
  const { language } = useHqText();
  const chosen = processes.filter((process) => selected.has(process.id));
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl border border-brand-earth/20 bg-white px-4 py-3">
      <p className="text-base">
        {chosen.length
          ? T(`محدد: ${formatNumber(chosen.length, language)} إجراء`, `${formatNumber(chosen.length, language)} selected`)
          : T('حدد إجراءً أو أكثر لفتح تذكرة لها: انقر صندوقاً، أو ⌘ أو Ctrl مع النقر لأكثر من صندوق، أو «تحديد منطقة بالسحب».', 'Select one or more processes to open a ticket: click a box, ⌘ or Ctrl-click for several, or “Select an area by dragging”.')}
      </p>
      {chosen.length > 0 && (
        <>
          <HqLink className={mainButton} navigate={navigate} to={{ name: 'devTicket', id: 'new', ws: workspace.key, targets: chosen.map((p) => `process:${p.id}`).join(',') }}>
            <Ticket aria-hidden="true" size={18} />{T('فتح تذكرة للمحدد', 'Open a ticket for the selection')}
          </HqLink>
          <button type="button" className={outlineButton} onClick={onClear}>{T('إلغاء التحديد', 'Clear selection')}</button>
        </>
      )}
    </div>
  );
}

function ProcessCanvas({ source, processes, selected, onSelect, navigate, onMoved }: {
  source: HqSource; processes: DevProcess[]; selected: ReadonlySet<string>; onSelect: (ids: ReadonlySet<string>) => void; navigate: Navigate; onMoved: () => void;
}) {
  const T = useT();
  const { language } = useHqText();
  const refusal = useRefusal();
  const [error, setError] = useState<string | null>(null);
  // Without a stored place: top-level processes in a row, each one's subprocesses in a column under it.
  const items = useMemo<CanvasItem[]>(() => {
    const tops = processes.filter((process) => !process.parentId || !processes.some((p) => p.id === process.parentId));
    const place = new Map<string, { x: number; y: number }>();
    const walk = (process: DevProcess, x: number, depth: number, row: { y: number }) => {
      place.set(process.id, { x: x + depth * 40, y: row.y });
      row.y += 170;
      for (const child of processes.filter((p) => p.parentId === process.id)) walk(child, x, depth + 1, row);
    };
    tops.forEach((top, index) => walk(top, index * 340, 0, { y: 0 }));
    return processes.map((process) => ({
      id: process.id,
      x: process.x ?? place.get(process.id)?.x ?? 0,
      y: process.y ?? place.get(process.id)?.y ?? 0,
      data: {
        title: process.title,
        child: Boolean(process.parentId),
        tone: process.status === 'not_usable' ? 'danger' : process.status ? 'success' : 'plain',
        body: (
          <>
            <StatusChip status={process.status} />
            <ConfirmedChip confirmed={process.confirmed} />
            <span className="w-full">{T(`${formatNumber(process.steps, language)} خطوات · ${formatNumber(process.screens, language)} شاشات · ${formatNumber(process.openTickets, language)} تذاكر مفتوحة`, `${formatNumber(process.steps, language)} steps · ${formatNumber(process.screens, language)} screens · ${formatNumber(process.openTickets, language)} open tickets`)}</span>
          </>
        ),
      },
    }));
  }, [processes, language]); // eslint-disable-line react-hooks/exhaustive-deps
  const edges = processes.filter((p) => p.parentId && processes.some((q) => q.id === p.parentId)).map((p) => ({ id: `${p.parentId}>${p.id}`, from: p.parentId!, to: p.id, dashed: true }));
  return (
    <div className="space-y-2">
      {error && <Notice tone="danger">{error}</Notice>}
      <p className="text-sm leading-6 text-brand-earth">{T('انقر مرتين على صندوق لفتح خطوات الإجراء. الخط المتقطع يصل الإجراء بفروعه.', 'Double-click a box to open its steps. A dashed line joins a process to its subprocesses.')}</p>
      <Canvas
        label={T('لوحة الإجراءات', 'Process board')}
        items={items}
        edges={edges}
        selected={selected}
        canConnect={false}
        onSelect={(ids) => onSelect(new Set(ids))}
        onOpen={(id) => navigate({ name: 'devProcess', id })}
        onMoved={(moved) => {
          setError(null);
          void placeItems(source, moved.map((m) => ({ kind: 'process' as const, ...m }))).catch((e) => { setError(refusal(e)); onMoved(); });
        }}
      />
    </div>
  );
}

/** The same processes as a list, for the keyboard, a phone and reading. */
function ProcessList({ processes, selected, onSelect, navigate }: { processes: DevProcess[]; selected: ReadonlySet<string>; onSelect: (ids: ReadonlySet<string>) => void; navigate: Navigate }) {
  const T = useT();
  const { language } = useHqText();
  const ordered: { process: DevProcess; depth: number }[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const process of processes.filter((p) => (p.parentId ?? null) === parent || (parent === null && p.parentId && !processes.some((q) => q.id === p.parentId)))) {
      if (ordered.some((item) => item.process.id === process.id)) continue;
      ordered.push({ process, depth });
      walk(process.id, depth + 1);
    }
  };
  walk(null, 0);
  return (
    <Section title={T('قائمة الإجراءات', 'Process list')}>
      <ul className="divide-y divide-brand-earth/10">
        {ordered.map(({ process, depth }) => (
          <li key={process.id} className="flex flex-wrap items-center gap-3 py-3" style={{ paddingInlineStart: `${depth * 24}px` }}>
            <input
              id={`pick-${process.id}`}
              type="checkbox"
              className="h-6 w-6 accent-[#6B4226]"
              checked={selected.has(process.id)}
              onChange={(event) => {
                const next = new Set(selected);
                if (event.target.checked) next.add(process.id); else next.delete(process.id);
                onSelect(next);
              }}
            />
            <label htmlFor={`pick-${process.id}`} className="sr-only">{T(`تحديد ${process.title}`, `Select ${process.title}`)}</label>
            <HqLink to={{ name: 'devProcess', id: process.id }} navigate={navigate} className="min-h-11 py-2 text-base font-bold text-brand-shade underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-earth">
              {process.title}
            </HqLink>
            <StatusChip status={process.status} />
            <ConfirmedChip confirmed={process.confirmed} />
            <span className="text-sm text-brand-earth">{T(`${formatNumber(process.steps, language)} خطوات · ${formatNumber(process.screens, language)} شاشات · ${formatNumber(process.sources, language)} مصادر · ${formatNumber(process.openTickets, language)} تذاكر مفتوحة`, `${formatNumber(process.steps, language)} steps · ${formatNumber(process.screens, language)} screens · ${formatNumber(process.sources, language)} sources · ${formatNumber(process.openTickets, language)} open tickets`)}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function NewProcess({ source, workspace, processes, onSaved }: { source: HqSource; workspace: DevWorkspace; processes: DevProcess[]; onSaved: (process: DevProcess) => void }) {
  const T = useT();
  const refusal = useRefusal();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [parentId, setParentId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!open) return <button type="button" className={mainButton} onClick={() => setOpen(true)}><Plus aria-hidden="true" size={18} />{T('إجراء جديد', 'New process')}</button>;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const saved = await saveProcess(source, { workspace: workspace.key, title, ...(parentId ? { parentId } : {}) });
      onSaved(saved);
      setTitle('');
      setParentId('');
      setOpen(false);
    } catch (e) {
      setError(refusal(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-3 rounded-2xl border border-brand-earth/20 bg-white p-4" noValidate>
      <Field label={T('اسم الإجراء', 'Process name')} htmlFor="new-process-title">
        <input id="new-process-title" className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus maxLength={200} />
      </Field>
      <PickOne id="new-process-parent" label={T('فرع من (اختياري)', 'Subprocess of (optional)')} value={parentId} onChange={setParentId}
        emptyLabel={T('إجراء رئيسي', 'A main process')} options={processes.map((process) => ({ value: process.id, label: process.title }))} />
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={mainButton} disabled={busy}><Busy busy={busy}>{null}</Busy>{T('إضافة', 'Add')}</button>
        <button type="button" className={outlineButton} onClick={() => { setOpen(false); setError(null); }}>{T('إلغاء', 'Cancel')}</button>
      </div>
    </form>
  );
}
