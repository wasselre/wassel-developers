import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ListChecks, Lock } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { useAppStore } from '@/stores/appStore';
import { useRecordDraft } from '@/hooks/useRecordDraft';
import DynamicField from '@/pages/Records/components/DynamicField';
import type { AppModel, AppRecord } from '@/types';
import { saveConflictText } from '@/lib/parties/errors';
import { fieldBySlug, isOverdue, hasNoNextAction, isClosedWon, isLostOrUnqualified, type ClientView, type ClientViewCtx } from '../../lib/clientView';
import { lifecycleHealthDisplay, lifecycleHealthExplanation } from '../../lib/lifecycleDisplay';
import { HealthBadge, VisitRatingStars } from '../clientChips';
import { ResultNote, TabCard, useResultLine, when } from './tabParts';

interface SalesNotesTabProps {
  view: ClientView;
  client: AppRecord;
  clientsModel: AppModel;
  ctx: ClientViewCtx;
  isAr: boolean;
  canEdit: boolean;
  now?: number;
}

function optionLabel(model: AppModel, slug: string, value: string | null, isAr: boolean): string | null {
  if (!value) return null;
  const f = fieldBySlug(model, slug);
  const opt = f?.options?.find((o) => o.value === value);
  return opt ? (isAr ? opt.label_ar : opt.label_en) || value : value;
}

/**
 * Lifecycle explanation (read-only derived facts) + an editable sales-notes box. Not mounted anywhere at 1d1ce14e
 * (PARITY C-D1); kept on the standard so a future mount is.
 */
export default function SalesNotesTab({ view, client, clientsModel, ctx, isAr, canEdit, now = Date.now() }: SalesNotesTabProps) {
  const L = (ar: string, en: string) => (isAr ? ar : en);
  const language = isAr ? 'ar' : 'en';
  const navigate = useNavigate();
  const saveRecord = useAppStore((s) => s.saveRecord);
  const health = lifecycleHealthDisplay(view.lifecycleHealth);
  const result = useResultLine();
  const notSet = <span className="client-tab__empty-value">{L('غير محدد', 'Not set')}</span>;

  // Resolve the source follow-up for "next action".
  const followupsModel = ctx.models.find((m) => m.name === 'followups');
  const nextFollowup = view.nextFollowupId && followupsModel
    ? (ctx.records[followupsModel.id] ?? []).find((r) => r.id === view.nextFollowupId) ?? null
    : null;

  // "Why" bullets — derived, read-only.
  const due = when(view.nextActionDueAt, language);
  const reasons: string[] = [];
  if (isOverdue(view, now)) reasons.push(L(`الإجراء التالي تجاوز موعده (${due ?? 'غير محدد'}).`, `Next action is past due (${due ?? 'not set'}).`));
  if (hasNoNextAction(view)) reasons.push(L('لا توجد متابعة مفتوحة.', 'No open follow-up exists.'));
  if (isClosedWon(view)) reasons.push(L('العميل في مرحلة "مغلق ناجح".', 'Client is in the "Closed won" stage.'));
  if (isLostOrUnqualified(view)) reasons.push(L(`العميل في مرحلة "${view.stage}".`, `Client is in the "${view.stage}" stage.`));

  // Editable general notes (NOT a derived field). Reuses the versioned save path.
  const notesField = fieldBySlug(clientsModel, 'notes');
  const { draft, patchDraft } = useRecordDraft(client);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const versionRef = useRef<{ id: string; version: number | null } | null>(null);
  if (versionRef.current?.id !== client.id) versionRef.current = { id: client.id, version: client.version ?? null };
  const notesDirty = notesField ? JSON.stringify(draft[notesField.name] ?? null) !== JSON.stringify(client.data[notesField.name] ?? null) : false;

  const saveNotes = async () => {
    if (!notesField) return;
    setSaving(true);
    result.clear();
    const next: AppRecord = { ...client, data: { ...client.data, [notesField.name]: draft[notesField.name] }, updated_at: new Date().toISOString() };
    const res = await saveRecord(next, { expectedVersion: versionRef.current?.version ?? null });
    setSaving(false);
    if (res.status === 'conflict') {
      result.say(saveConflictText(res, isAr), 'failed');
      return;
    }
    if (res.status === 'queued') result.say(L('حفظنا الملاحظات على هذا الجهاز، وستُرسل عند عودة الاتصال.', 'We saved the notes on this device; they are sent when the connection is back.'));
    else setSaved(true);
    if (res.status !== 'queued' && versionRef.current) versionRef.current = { id: client.id, version: (versionRef.current.version ?? 0) + 1 };
  };

  return (
    <div className="client-tab client-tab--two" data-client-tab="sales-notes">
      <TabCard title={L('دورة الحياة', 'Lifecycle')} titleId="client-lifecycle-title">
        <div><HealthBadge value={view.lifecycleHealth} isAr={isAr} /></div>
        <p className="client-tab__text">{lifecycleHealthExplanation(view.lifecycleHealth, isAr)}</p>
        {reasons.length > 0 && <ul className="client-tab__list">{reasons.map((r, i) => <li key={i} className="client-tab__text">{r}</li>)}</ul>}
        <p className="client-tab__sub">{L('الحالة:', 'State:')} {isAr ? health.label_ar : health.label_en}</p>
      </TabCard>

      <TabCard title={L('مصدر المتابعة التالية', 'Next follow-up source')} titleId="client-next-source-title">
        {nextFollowup ? (
          <button
            type="button"
            className="client-tab__row"
            onClick={() => navigate(`/model/followups/${nextFollowup.id}?returnTo=${encodeURIComponent(`/model/clients/${client.id}`)}`)}
          >
            <span className="client-tab__row-icon" aria-hidden="true"><ListChecks /></span>
            <span className="client-tab__row-body">
              <span className="client-tab__sub">{L('افتح المتابعة المفتوحة', 'Open the active follow-up')}</span>
              {due && <span className="client-tab__meta">{due}</span>}
            </span>
          </button>
        ) : (
          <p className="client-tab__note">{L('لا توجد متابعة مفتوحة مرتبطة.', 'No active follow-up linked.')}</p>
        )}
      </TabCard>

      <TabCard title={L('الخسارة', 'Loss details')} titleId="client-loss-title">
        <dl className="client-tab__facts">
          <div className="client-tab__fact"><dt>{L('سبب الخسارة', 'Lost reason')}</dt><dd>{optionLabel(clientsModel, 'lost_reason', view.lostReason, isAr) ?? notSet}</dd></div>
          <div className="client-tab__fact"><dt>{L('تاريخ الخسارة', 'Lost at')}</dt><dd>{when(view.lostAt, language) ?? notSet}</dd></div>
        </dl>
        <p className="client-tab__meta">{L('تُحسب تلقائياً ولا تُعدّل.', 'Computed automatically; not editable.')}</p>
      </TabCard>

      <TabCard title={L('تقييم الزيارة الأخيرة', 'Latest visit rating')} titleId="client-visit-rating-title">
        {typeof view.latestVisitRating === 'number' && view.latestVisitRating > 0 ? (
          <div className="client-tab__chips">
            <VisitRatingStars rating={view.latestVisitRating} size={18} />
            <span className="client-tab__sub"><bdi>{view.latestVisitRating}/5</bdi></span>
            {when(view.latestVisitRatedAt, language) && <span className="client-tab__meta">{when(view.latestVisitRatedAt, language)}</span>}
          </div>
        ) : (
          <p className="client-tab__note">{L('لا يوجد تقييم زيارة بعد.', 'No visit rating yet.')}</p>
        )}
        <p className="client-tab__meta">{L('تُحسب من سجل الزيارة ولا تُعدّل.', 'Mirrored from the visit record; not editable.')}</p>
      </TabCard>

      {notesField && (
        <TabCard
          className="client-tab__wide"
          title={isAr ? notesField.label_ar : notesField.label_en}
          titleId="client-sales-notes-title"
          actions={!canEdit ? <span className="client-tab__lock"><Lock aria-hidden="true" /> {L('عرض فقط', 'Read-only')}</span> : undefined}
        >
          {canEdit ? (
            <>
              <DynamicField
                field={notesField}
                value={draft[notesField.name]}
                onChange={(v) => { setSaved(false); patchDraft({ [notesField.name]: v }); }}
                recordData={draft}
                modelId={clientsModel.id}
                recordId={client.id}
              />
              <ResultNote line={result.line} onClose={result.clear} closeLabel={L('إخفاء', 'Hide')} />
              <div className="client-tab__end">
                <Button
                  busy={saving}
                  savable
                  result={saved && !notesDirty ? 'saved' : undefined}
                  onResultEnd={() => setSaved(false)}
                  disabled={!notesDirty && !saved}
                  disabledReason={!notesDirty && !saved ? L('اكتب ملاحظة أولاً حتى تحفظها.', 'Write a note first to save it.') : undefined}
                  onClick={() => void saveNotes()}
                >
                  {L('حفظ الملاحظات', 'Save notes')}
                </Button>
              </div>
            </>
          ) : (
            <p className="client-tab__note">{typeof client.data[notesField.name] === 'string' ? (client.data[notesField.name] as string) : L('لا توجد ملاحظات.', 'No notes.')}</p>
          )}
        </TabCard>
      )}
    </div>
  );
}
