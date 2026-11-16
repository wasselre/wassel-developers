import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { TextField } from '@/components/ui/standard/Field';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { formatDate } from '@/components/ui/standard/dates';
import { latinDigits } from '@/components/ui/standard/format';
import type { StandardLanguage } from '@/components/ui/standard/language';
import { useHas } from '@/lib/access/useAccess';
import { deleteBuilding, listBuildings, saveBuilding, type Building } from '@/lib/reader/data';
import './reader.css';

const TEXT = {
  ar: {
    title: 'المباني', empty: 'لا مبانٍ بعد. أضف مباني المشروع لتُختار في الوحدات وتُرقَّم بها.', add: 'إضافة مبنى', edit: 'تعديل', remove: 'حذف',
    name: 'اسم المبنى', phase: 'المرحلة', floors: 'عدد الأدوار', handover: 'التسليم المتوقع', save: 'حفظ المبنى', cancel: 'إلغاء', new: 'مبنى جديد',
    removeTitle: 'حذف المبنى من القائمة', removeConsequence: 'يُحذف من قائمة المشروع فقط. الوحدات تبقى على اسم المبنى المحفوظ فيها.',
    nameRequired: 'اكتب اسم المبنى', duplicate: 'يوجد مبنى بهذا الاسم في المشروع', floorsLine: (n: number) => `${n} أدوار`,
  },
  en: {
    title: 'Buildings', empty: 'No buildings yet. Add the project’s buildings so units can pick them and be numbered by them.', add: 'Add building', edit: 'Edit', remove: 'Remove',
    name: 'Building name', phase: 'Phase', floors: 'Floors', handover: 'Expected handover', save: 'Save building', cancel: 'Cancel', new: 'New building',
    removeTitle: 'Remove the building from the list', removeConsequence: 'It leaves the project list only. Units keep the building name they hold.',
    nameRequired: 'Enter the building name', duplicate: 'The project already has a building with this name', floorsLine: (n: number) => `${n} floors`,
  },
};

/** The project's buildings and phases (P1): a list per project, edited by whoever edits projects. */
export function BuildingsPanel({ projectId, language }: { projectId: string; language: StandardLanguage }) {
  const t = TEXT[language];
  const canEdit = useHas('inventory', 'projects.edit');
  const [rows, setRows] = useState<Building[] | null>(null);
  const [editing, setEditing] = useState<{ id: string | null; name: string; phase: string; floors: string; handover: string } | null>(null);
  const [removing, setRemoving] = useState<Building | null>(null);
  const [problem, setProblem] = useState<string | undefined>();
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setRows(await listBuildings(projectId)); } catch (err) { setFailure((f) => ({ message: err instanceof Error ? err.message : String(err), attempt: (f?.attempt ?? 0) + 1 })); }
  }, [projectId]);
  useEffect(() => { void load(); }, [load]);

  const save = async (): Promise<void> => {
    if (!editing) return;
    if (!editing.name.trim()) { setProblem(t.nameRequired); return; }
    setBusy(true);
    try {
      const floors = editing.floors.trim() ? Number(latinDigits(editing.floors)) : null;
      await saveBuilding(projectId, { id: editing.id, name: editing.name.trim(), phase: editing.phase.trim() || null, floors: Number.isFinite(floors) ? floors : null, handover_date: editing.handover || null });
      setEditing(null);
      await load();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (/duplicate|unique|23505/i.test(message)) setProblem(t.duplicate);
      else setFailure((f) => ({ message, attempt: (f?.attempt ?? 0) + 1 }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="inventory-panel" aria-labelledby="buildings-title">
      <div className="reader__row reader__row--between">
        <h3 id="buildings-title">{t.title}</h3>
        {canEdit && <Button tone="secondary" aria-haspopup="dialog" onClick={() => { setProblem(undefined); setEditing({ id: null, name: '', phase: '', floors: '', handover: '' }); }}>{t.add}</Button>}
      </div>
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} onRetry={load} />}
      {rows && rows.length === 0 && <p className="reader__note">{t.empty}</p>}
      {rows && rows.length > 0 && (
        <ul className="reader__runs">
          {rows.map((b) => (
            <li key={b.id} className="reader__run">
              <span>
                <strong dir="auto">{b.name}</strong>
                {b.phase && <> · <span dir="auto">{b.phase}</span></>}
                {b.floors != null && <> · <Num>{t.floorsLine(b.floors)}</Num></>}
                {b.handover_date && <> · <Num>{formatDate(b.handover_date, new Date(), language)}</Num></>}
              </span>
              {canEdit && (
                <span className="reader__row">
                  <Button tone="quiet" aria-haspopup="dialog" onClick={() => { setProblem(undefined); setEditing({ id: b.id, name: b.name, phase: b.phase ?? '', floors: b.floors == null ? '' : String(b.floors), handover: b.handover_date ?? '' }); }}>{t.edit}</Button>
                  <Button tone="quiet" aria-haspopup="dialog" onClick={() => setRemoving(b)}>{t.remove}</Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <Overlay open={!!editing} onClose={() => setEditing(null)} title={editing?.id ? editing.name : t.new}
        primary={{ label: t.save, onClick: save, busy, disabledReason: editing && !editing.name.trim() ? t.nameRequired : undefined }} secondary={{ label: t.cancel, onClick: () => setEditing(null), initialFocus: true }}>
        {editing && (
          <div className="reader__settings">
            <TextField id="building-name" label={t.name} value={editing.name} onChange={(v) => { setProblem(undefined); setEditing({ ...editing, name: v }); }} required error={problem} dir="auto" maxLength={60} />
            {problem && <p className="reader__field-problem" role="alert">{problem}</p>}
            <TextField id="building-phase" label={t.phase} value={editing.phase} onChange={(v) => setEditing({ ...editing, phase: v })} dir="auto" maxLength={60} />
            <TextField id="building-floors" label={t.floors} value={editing.floors} onChange={(v) => setEditing({ ...editing, floors: v.replace(/[^\d\u0660-\u0669]/g, '') })} inputMode="numeric" dir="ltr" />
            <DatePicker label={t.handover} value={editing.handover} onChange={(v) => setEditing({ ...editing, handover: v })} />
          </div>
        )}
      </Overlay>
      <ConfirmAction open={!!removing} onClose={() => setRemoving(null)} title={t.removeTitle} consequence={t.removeConsequence} actionLabel={t.remove}
        onConfirm={async () => { if (removing) { await deleteBuilding(removing.id); setRemoving(null); await load(); } }} />
    </section>
  );
}
