import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { Choices } from './Choices';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { Overlay } from '@/components/ui/standard/Overlay';
import type { StandardLanguage } from '@/components/ui/standard/language';
import { useHas } from '@/lib/access/useAccess';
import { listRecordFiles, type RecordFileEntry } from '@/lib/files/recordFiles';
import { listTypePlans, setTypePlan, type TypePlan } from '@/lib/reader/data';
import type { AppRecord } from '@/types';
import './reader.css';

const TEXT = {
  ar: {
    title: 'مخطط لكل نموذج', hint: 'اختر ملف المخطط لكل نموذج مرة واحدة؛ تعرضه كل وحدة من النموذج ليس لها مخطط خاص بها.',
    empty: 'لا نماذج في وحدات هذا المشروع بعد.', none: 'بلا مخطط', choose: 'اختيار المخطط', clear: 'إزالة', save: 'حفظ', cancel: 'إلغاء',
    chosen: 'مخطط محدد', pickFirst: 'اختر ملفًا من ملفات المشروع أولًا', loading: 'جارٍ تحميل ملفات المشروع…', noFiles: 'لا صور أو ملفات PDF بين ملفات المشروع. ارفع المخطط في تبويب الملفات أولًا.', units: (n: number) => `${n} وحدة`,
  },
  en: {
    title: 'A plan for each model', hint: 'Choose the plan file for each model once; every unit of that model without its own plan shows it.',
    empty: 'This project’s units have no models yet.', none: 'No plan', choose: 'Choose plan', clear: 'Remove', save: 'Save', cancel: 'Cancel',
    chosen: 'Plan chosen', pickFirst: 'Choose one of the project’s files first', loading: 'Loading the project’s files…', noFiles: 'The project has no pictures or PDFs among its files. Upload the plan in the Files tab first.', units: (n: number) => `${n} units`,
  },
};

/**
 * The project's pictures and PDFs, each file once: one upload can be linked to the project twice (as a marketing
 * file and as an attachment), and the picker listed it twice (WhatsApp test, 10 Dec).
 */
export function planFileChoices(entries: readonly RecordFileEntry[]): RecordFileEntry[] {
  const seen = new Set<string>();
  return entries.filter((f) => /^image\/|pdf$/i.test(f.file.mime_type) && !seen.has(f.file.id) && !!seen.add(f.file.id));
}

/** Floor plans per unit type (P1): one of the project's own files per model. Managing it needs project_files.manage. */
export function TypePlansPanel({ projectId, projectModelId, units, language }: { projectId: string; projectModelId: string; units: AppRecord[]; language: StandardLanguage }) {
  const t = TEXT[language];
  const canManage = useHas('inventory', 'project_files.manage');
  const [plans, setPlans] = useState<TypePlan[]>([]);
  const [files, setFiles] = useState<RecordFileEntry[] | null>(null);
  const [choosing, setChoosing] = useState<{ model: string; file: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const fail = (err: unknown): void => setFailure((f) => ({ message: err instanceof Error ? err.message : String(err), attempt: (f?.attempt ?? 0) + 1 }));
  const load = useCallback(async () => { try { setPlans(await listTypePlans(projectId)); } catch (err) { fail(err); } }, [projectId]);
  useEffect(() => { void load(); }, [load]);
  const models = useMemo(() => {
    const counts = new Map<string, number>();
    for (const u of units) {
      const m = typeof u.data.unit_model === 'string' ? u.data.unit_model.trim() : '';
      if (m) counts.set(m, (counts.get(m) ?? 0) + 1);
    }
    return [...counts].sort((a, b) => a[0].localeCompare(b[0]));
  }, [units]);
  const open = async (model: string): Promise<void> => {
    setChoosing({ model, file: plans.find((p) => p.unit_model === model)?.file_id ?? '' });
    if (files === null) {
      try { setFiles(planFileChoices(await listRecordFiles(projectModelId, projectId))); } catch (err) { fail(err); setFiles([]); }
    }
  };
  const save = async (fileId: string | null): Promise<void> => {
    if (!choosing) return;
    setBusy(true);
    try { await setTypePlan(projectId, choosing.model, fileId); setChoosing(null); await load(); } catch (err) { fail(err); } finally { setBusy(false); }
  };
  const nameOf = (fileId: string): string => files?.find((f) => f.file.id === fileId)?.file.title ?? files?.find((f) => f.file.id === fileId)?.file.original_name ?? t.chosen;
  return (
    <section className="inventory-panel" aria-labelledby="type-plans-title">
      <h3 id="type-plans-title">{t.title}</h3>
      <p className="reader__note">{t.hint}</p>
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} onRetry={load} />}
      {models.length === 0 ? <p className="reader__note">{t.empty}</p> : (
        <ul className="reader__runs">
          {models.map(([model, count]) => {
            const plan = plans.find((p) => p.unit_model === model);
            return (
              <li key={model} className="reader__run">
                <span><strong dir="auto">{model}</strong> · {t.units(count)} · {plan ? nameOf(plan.file_id) : t.none}</span>
                {canManage && <Button tone="quiet" aria-haspopup="dialog" onClick={() => { void open(model); }}>{t.choose}</Button>}
              </li>
            );
          })}
        </ul>
      )}
      <Overlay open={!!choosing} onClose={() => setChoosing(null)} title={choosing?.model ?? t.title}
        primary={{ label: t.save, onClick: () => save(choosing?.file || null), busy, disabledReason: choosing && !choosing.file ? t.pickFirst : undefined }}
        secondary={{ label: t.cancel, onClick: () => setChoosing(null), initialFocus: true }}>
        {choosing && (files === null ? <p className="reader__note" role="status">{t.loading}</p> : files.length === 0 ? <p className="reader__note">{t.noFiles}</p> : (
          <div className="reader__settings">
            <Choices label={t.choose} options={files.map((f) => ({ value: f.file.id, label: f.file.title || f.file.original_name }))}
              value={choosing.file} onChange={(v) => setChoosing({ ...choosing, file: v })} />
            {plans.some((p) => p.unit_model === choosing.model) && <div className="reader__row"><Button tone="quiet" onClick={() => { void save(null); }}>{t.clear}</Button></div>}
          </div>
        ))}
      </Overlay>
    </section>
  );
}
