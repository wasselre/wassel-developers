import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { TextField } from '@/components/ui/standard/Field';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { latinDigits } from '@/components/ui/standard/format';
import type { StandardLanguage } from '@/components/ui/standard/language';
import { useHas } from '@/lib/access/useAccess';
import { structLabel, type PlanRow } from '@/lib/projects/paymentPlans';
import { saveProjectPlans, useProjectPlans } from '@/lib/projects/projectPlans';
import './reader.css';

const TEXT = {
  ar: {
    title: 'خطط الدفع للمشروع', hint: 'تُحدَّد مرة واحدة للمشروع، وتعرضها كل وحدة ليس لها خطة خاصة بسعرها. خطة الوحدة الخاصة تبقى هي المعتمدة.',
    empty: 'لا خطط للمشروع بعد.', edit: 'تعديل الخطط', add: 'إضافة خطة', remove: 'حذف الخطة', save: 'حفظ الخطط', cancel: 'إلغاء',
    name: 'اسم الخطة (اختياري)', down: 'المقدم %', during: 'أثناء الإنشاء %', on: 'عند التسليم %', after: 'بعد التسليم %', schedule: 'تفاصيل الدفعات (اختياري)',
    sum: (n: number) => `المجموع ${n}٪ ويجب أن يكون 100٪`, plan: (n: number) => `الخطة ${n}`,
  },
  en: {
    title: 'Project payment plans', hint: 'Set once for the project; every unit without a plan of its own offers them at its own price. A unit’s own plan still wins.',
    empty: 'No project plans yet.', edit: 'Edit plans', add: 'Add plan', remove: 'Remove plan', save: 'Save plans', cancel: 'Cancel',
    name: 'Plan name (optional)', down: 'Down payment %', during: 'During construction %', on: 'On handover %', after: 'After handover %', schedule: 'Payment schedule (optional)',
    sum: (n: number) => `Shares add up to ${n}%; they must add up to 100%`, plan: (n: number) => `Plan ${n}`,
  },
};

type Draft = { plan: string; down: string; before_handover: string; on_handover: string; after_handover: string; schedule: string };
const toDraft = (p: PlanRow): Draft => ({ plan: p.plan ?? '', down: String(p.down ?? 0), before_handover: String(p.before_handover ?? 0), on_handover: String(p.on_handover ?? 0), after_handover: String(p.after_handover ?? 0), schedule: p.schedule ?? '' });
const n = (v: string): number => { const x = Number(latinDigits(v).replace(/[^\d.]/g, '')); return Number.isFinite(x) ? x : 0; };
const total = (d: Draft): number => n(d.down) + n(d.before_handover) + n(d.on_handover) + n(d.after_handover);

/** Payment plans set once on the project (P1); editing needs projects.edit, and the database checks it again. */
export function ProjectPlansPanel({ projectId, language }: { projectId: string; language: StandardLanguage }) {
  const t = TEXT[language];
  const isAr = language === 'ar';
  const canEdit = useHas('inventory', 'projects.edit');
  const plans = useProjectPlans(projectId);
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  useEffect(() => { setFailure(null); }, [drafts === null]);
  const bad = drafts?.findIndex((d) => total(d) !== 100) ?? -1;
  const save = async (): Promise<void> => {
    if (!drafts || bad >= 0) return;
    setBusy(true);
    try {
      await saveProjectPlans(projectId, drafts.map((d) => ({ plan: d.plan.trim() || undefined, down: n(d.down), before_handover: n(d.before_handover), on_handover: n(d.on_handover), after_handover: n(d.after_handover), schedule: d.schedule.trim() || undefined })));
      setDrafts(null);
    } catch (err) {
      setFailure((f) => ({ message: err instanceof Error ? err.message : String(err), attempt: (f?.attempt ?? 0) + 1 }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="inventory-panel" aria-labelledby="project-plans-title">
      <div className="reader__row reader__row--between">
        <h3 id="project-plans-title">{t.title}</h3>
        {canEdit && <Button tone="secondary" aria-haspopup="dialog" onClick={() => setDrafts(plans.length ? plans.map(toDraft) : [toDraft({ down: 10, before_handover: 70, on_handover: 20, after_handover: 0 })])}>{t.edit}</Button>}
      </div>
      <p className="reader__note">{t.hint}</p>
      {plans.length === 0 ? <p className="reader__note">{t.empty}</p> : (
        <ul className="reader__runs">
          {plans.map((p, i) => (
            <li key={i} className="reader__run">
              <span>{p.plan && <strong dir="auto">{p.plan} · </strong>}<Num>{structLabel(p, isAr)}</Num></span>
            </li>
          ))}
        </ul>
      )}
      <Overlay open={!!drafts} onClose={() => setDrafts(null)} title={t.title} size="wide"
        primary={{ label: t.save, onClick: save, busy, disabledReason: bad >= 0 && drafts ? t.sum(total(drafts[bad]!)) : undefined }}
        secondary={{ label: t.cancel, onClick: () => setDrafts(null), initialFocus: true }}>
        {drafts && (
          <div className="reader__settings">
            {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
            {drafts.map((d, i) => {
              const set = (patch: Partial<Draft>): void => setDrafts(drafts.map((x, j) => (j === i ? { ...x, ...patch } : x)));
              const sum = total(d);
              return (
                <fieldset key={i} className="reader__panel" style={{ margin: 0 }}>
                  <legend className="reader__note">{t.plan(i + 1)}</legend>
                  <TextField id={`plan-${i}-name`} label={t.name} value={d.plan} onChange={(v) => set({ plan: v })} dir="auto" maxLength={60} />
                  <div className="reader__fields">
                    {(['down', 'before_handover', 'on_handover', 'after_handover'] as const).map((k) => (
                      <TextField key={k} id={`plan-${i}-${k}`} label={k === 'down' ? t.down : k === 'before_handover' ? t.during : k === 'on_handover' ? t.on : t.after}
                        value={d[k]} onChange={(v) => set({ [k]: v.replace(/[^\d.\u0660-\u0669\u066b]/g, '') })} inputMode="decimal" dir="ltr" />
                    ))}
                  </div>
                  {sum !== 100 && <p className="reader__field-problem">{t.sum(sum)}</p>}
                  <TextField id={`plan-${i}-schedule`} label={t.schedule} value={d.schedule} onChange={(v) => set({ schedule: v })} textarea rows={2} dir="auto" maxLength={1000} />
                  {drafts.length > 1 && <div className="reader__row"><Button tone="quiet" onClick={() => setDrafts(drafts.filter((_, j) => j !== i))}>{t.remove}</Button></div>}
                </fieldset>
              );
            })}
            {drafts.length < 20 && <div className="reader__row"><Button tone="secondary" onClick={() => setDrafts([...drafts, toDraft({ down: 100 })])}>{t.add}</Button></div>}
          </div>
        )}
      </Overlay>
    </section>
  );
}
