/**
 * «البوابات» — the client's registrations in developer / marketer broker
 * portals, one row per portal, managed like the client's options.
 *
 * Two statuses per row:
 *   - our status    — what WE know (registered / another broker's / failed …).
 *                     Set by every registration run; a rep can correct it.
 *   - portal status — exactly what the PORTAL says (e.g. «جديد» / «مفتوح»),
 *                     refreshed by the daily 12:00 status check or «تحديث الحالات».
 * Each row keeps its history (runs, checks, status changes, edits) and notes.
 *
 * Data: /api/portal-registration (registrations_for / registration_update /
 * registration_add / status_check) — see api/_lib/portalRegistrations.ts.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, RefreshCw, Pencil, History } from 'lucide-react';
import type { AppRecord } from '@/types';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { formatDate, toDateValue } from '@/components/ui/standard/dates';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { TextField } from '@/components/ui/standard/Field';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { LoadingShapes } from '@/components/ui/standard/States';
import {
  fetchClientRegistrations, updateClientRegistration, addClientRegistration, requestPortalStatusCheck,
  REGISTRATION_OUR_STATUSES,
  type ClientPortalRegistration, type RegistrationPortal, type RegistrationOurStatus,
} from '@/lib/portalRegistration/client';
import { requestFailureText, ResultNote, useResultLine, when } from './tabParts';

interface Props {
  client: AppRecord;
  isAr: boolean;
  canEdit: boolean;
}

/** B1.6: registered is green, failed is red; the rest are sand (in progress, another broker's) or quiet. */
const STATUS_META: Record<RegistrationOurStatus, { ar: string; en: string; tone: StatusTone }> = {
  not_registered: { ar: 'غير مسجّل', en: 'Not registered', tone: 'quiet' },
  registering: { ar: 'جارٍ التسجيل', en: 'Registering', tone: 'sand' },
  registered: { ar: 'مسجّل', en: 'Registered', tone: 'success' },
  already_registered: { ar: 'لدى وسيط آخر', en: "Another broker's", tone: 'sand' },
  failed: { ar: 'فشل', en: 'Failed', tone: 'danger' },
};

const VIA_META: Record<string, { ar: string; en: string }> = {
  auto: { ar: 'تلقائي من الإعلان', en: 'Auto from ad' },
  manual_run: { ar: 'زر التسجيل', en: 'Register button' },
  manual_entry: { ar: 'أُضيف يدوياً', en: 'Added by hand' },
  portal_sync: { ar: 'وُجد في البوابة', en: 'Found in the portal' },
};

const LIVE_CHECK = new Set(['queued', 'running', 'awaiting_input']);
const POLL_MS = 15_000;

/** A calendar day in Riyadh (C4, B6.3/B6.4), or null. */
function dayText(iso: string | null, isAr: boolean): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return formatDate(toDateValue(d), new Date(), isAr ? 'ar' : 'en');
}

type Draft = { our_status: RegistrationOurStatus; portal_status: string; portal_ref: string; notes: string };

export default function ClientPortalsTab({ client, isAr, canEdit }: Props) {
  const L = (ar: string, en: string) => (isAr ? ar : en);
  const language = isAr ? 'ar' : 'en';
  const result = useResultLine();
  const [rows, setRows] = useState<ClientPortalRegistration[]>([]);
  const [portals, setPortals] = useState<RegistrationPortal[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<{ text: string; attempt: number } | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<ClientPortalRegistration | null>(null);
  const [checking, setChecking] = useState(false);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const res = await fetchClientRegistrations(client.id);
      setRows(res.registrations);
      setPortals(res.portals);
      setLoadError(null);
    } catch (err) {
      console.error('[ClientPortalsTab] load failed:', err instanceof Error ? err.message : String(err));
      setLoadError((current) => ({ text: requestFailureText(err, isAr, 'load'), attempt: (current?.attempt ?? 0) + 1 }));
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [client.id, isAr]);

  useEffect(() => { void load(); }, [load]);

  const portalById = useMemo(() => new Map(portals.map((p) => [p.id, p])), [portals]);
  // Portals this client is in that can check statuses automatically.
  const checkablePortals = useMemo(
    () => rows.map((r) => portalById.get(r.portal_record_id)).filter((p): p is RegistrationPortal => !!p && p.can_check_status)
      .filter((p, i, a) => a.findIndex((x) => x.id === p.id) === i),
    [rows, portalById],
  );
  const busy = rows.some((r) => r.our_status === 'registering')
    || checkablePortals.some((p) => p.last_check && LIVE_CHECK.has(p.last_check.status));

  // While a run or a status check is live, follow it without a manual refresh.
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => { void load(true); }, POLL_MS);
    return () => clearInterval(t);
  }, [busy, load]);

  const lastCheckLabel = useMemo(() => {
    const done = checkablePortals.map((p) => p.last_check).filter((c) => c && c.status === 'done' && c.finished_at) as NonNullable<RegistrationPortal['last_check']>[];
    if (!done.length) return null;
    const sorted = done.map((c) => c.finished_at!).sort();
    return when(sorted[sorted.length - 1]!, language);
  }, [checkablePortals, language]);

  const checkNow = async () => {
    if (!checkablePortals.length) return;
    setChecking(true);
    try {
      for (const p of checkablePortals) await requestPortalStatusCheck(p.id);
      result.say(L(
        `طلبنا فحص الحالات في ${checkablePortals.length === 1 ? 'بوابة واحدة' : `${checkablePortals.length} بوابات`}. إن احتاجت البوابة رمزاً فسيُطلب على واتساب العمليات.`,
        `We asked for a status check in ${checkablePortals.length} portal${checkablePortals.length > 1 ? 's' : ''}. If a portal needs a code, the operations WhatsApp will ask for it.`,
      ));
      await load(true);
    } catch (err) {
      console.error('[ClientPortalsTab] status check failed:', err instanceof Error ? err.message : String(err));
      result.say(`${L('لم نطلب فحص الحالات.', 'The status check was not requested.')} ${requestFailureText(err, isAr)}`, 'failed');
    } finally {
      setChecking(false);
    }
  };

  const toggle = (id: string) => setExpanded((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  if (loading) return <LoadingShapes variant="list" rows={2} label={L('جارٍ تحميل تسجيلات البوابات…', 'Loading portal registrations…')} />;
  if (loadError) {
    return (
      <FailureBanner
        message={`${L('لم نتمكن من تحميل تسجيلات البوابات.', 'The portal registrations did not load.')} ${loadError.text}`}
        attempt={loadError.attempt}
        onRetry={() => load()}
        placement="in-place"
      />
    );
  }

  const usedPortalIds = new Set(rows.map((r) => r.portal_record_id));
  const addablePortals = portals.filter((p) => p.is_active && !usedPortalIds.has(p.id));

  return (
    <div className="client-tab" data-client-tab="portals">
      <div className="client-tab__card-head">
        <div>
          <h3 className="client-tab__sub">
            {L('تسجيلات العميل في البوابات', 'Portal registrations')} (<Num>{rows.length}</Num>)
          </h3>
          {(lastCheckLabel || checkablePortals.length > 0) && (
            <p className="client-tab__meta">
              {lastCheckLabel
                ? L(`آخر فحص للحالات: ${lastCheckLabel}`, `Statuses last checked: ${lastCheckLabel}`)
                : L('لم تُفحص الحالات بعد', 'Statuses not checked yet')}
            </p>
          )}
        </div>
        <div className="client-tab__actions">
          {checkablePortals.length > 0 && (
            <Button tone="secondary" icon={<RefreshCw />} busy={checking} onClick={() => void checkNow()}>
              {L('تحديث الحالات', 'Check statuses')}
            </Button>
          )}
          {canEdit && addablePortals.length > 0 && (
            <Button tone="secondary" icon={<Plus />} onClick={() => setAdding(true)}>
              {L('تسجيل يدوي', 'Add manually')}
            </Button>
          )}
        </div>
      </div>
      <ResultNote line={result.line} onClose={result.clear} closeLabel={L('إخفاء', 'Hide')} />

      {rows.length === 0 && (
        <p className="client-tab__note">
          {L(
            'لم يُسجَّل هذا العميل في أي بوابة بعد. يُسجَّل عملاء الإعلانات تلقائياً، ويمكن التسجيل من زر «التسجيل في البوابة» في المحادثة، أو إضافة تسجيل تمّ خارج التطبيق يدوياً.',
            'This client is not in any portal yet. Ad leads register automatically; you can also register from «Register in portal» in the chat, or add one made outside the app by hand.',
          )}
        </p>
      )}

      <ul className="client-tab__list">
        {rows.map((r) => {
          const meta = STATUS_META[r.our_status];
          const portal = portalById.get(r.portal_record_id);
          const open = expanded.has(r.id);
          // A check stamps last_checked_at on every client it FINDS, while it runs —
          // so "not seen" = no stamp since that check was created.
          const lastCheck = portal?.last_check;
          const notSeenInLastCheck = !!lastCheck && lastCheck.status === 'done' && r.our_status === 'registered'
            && (!r.last_checked_at || new Date(r.last_checked_at).getTime() < new Date(lastCheck.created_at).getTime());
          const via = r.registered_via ? VIA_META[r.registered_via] : undefined;
          const since = dayText(r.portal_status_changed_at, isAr);
          const registered = dayText(r.registered_at, isAr);
          return (
            <li key={r.id} className="client-tab__option" data-registration={r.id}>
              <div className="client-tab__option-head">
                <div className="client-tab__option-name">
                  <h4 className="client-tab__option-title">{portal?.name ?? L('بوابة غير معروفة', 'Unknown portal')}</h4>
                  <p className="client-tab__meta">
                    {r.project_names.length ? r.project_names.join(L('، ', ', ')) : L('بدون مشروع محدد', 'No project recorded')}
                    {r.registered_as.length > 0 && r.registered_as.join() !== r.project_names.join()
                      && ` · ${L('سُجّل تحت', 'registered as')}: ${r.registered_as.join(L('، ', ', '))}`}
                  </p>
                </div>
                <StatusChip tone={meta.tone}>{isAr ? meta.ar : meta.en}</StatusChip>
              </div>
              <dl className="client-tab__specs">
                <div>
                  <dt>{L('حالة البوابة', 'Portal status')}</dt>
                  <dd className={r.portal_status ? undefined : 'client-tab__empty-value'}>
                    {r.portal_status ?? L('غير معروفة', 'Not known')}
                    {r.portal_status && since && <span className="client-tab__meta"> {L('منذ', 'since')} {since}</span>}
                  </dd>
                </div>
                <div>
                  <dt>{L('رقم البوابة', 'Portal ref')}</dt>
                  <dd className={r.portal_ref ? undefined : 'client-tab__empty-value'}>{r.portal_ref ? <bdi dir="ltr">{r.portal_ref}</bdi> : L('غير مسجل', 'None')}</dd>
                </div>
                <div>
                  <dt>{L('تاريخ التسجيل', 'Registered')}</dt>
                  <dd className={registered ? undefined : 'client-tab__empty-value'}>
                    {registered ?? L('غير معروف', 'Not known')}
                    {via && <span className="client-tab__meta"> · {isAr ? via.ar : via.en}</span>}
                  </dd>
                </div>
              </dl>
              {notSeenInLastCheck && (
                <p className="client-tab__warn">
                  {L(
                    `لم يظهر هذا العميل ضمن عملائنا في آخر فحص لـ«${portal?.name ?? ''}». تأكّد من تسجيله في البوابة.`,
                    `This client was not on our list in the last «${portal?.name ?? ''}» check. Confirm the registration in the portal.`,
                  )}
                </p>
              )}
              {r.notes && <p className="client-tab__note">{r.notes}</p>}
              <div className="client-tab__actions">
                {canEdit && (
                  <Button tone="secondary" icon={<Pencil />} onClick={() => setEditing(r)}>{L('تعديل التسجيل', 'Edit registration')}</Button>
                )}
                <Button tone="quiet" icon={<History />} aria-expanded={open} onClick={() => toggle(r.id)}>
                  {open ? L('إخفاء السجل', 'Hide history') : L('سجل هذا التسجيل', 'History')}
                </Button>
              </div>
              {open && (
                r.events.length === 0 ? (
                  <p className="client-tab__meta">{L('لا أحداث بعد.', 'No events yet.')}</p>
                ) : (
                  <ul className="client-tab__list client-tab__divided" aria-label={L('سجل هذا التسجيل', 'History')}>
                    {r.events.map((e) => (
                      <li key={e.id} className="client-tab__text">
                        <span className="client-tab__meta">{when(e.created_at, language) ?? ''}</span>
                        {' · '}
                        {isAr ? e.summary_ar : e.summary_en}
                      </li>
                    ))}
                  </ul>
                )
              )}
            </li>
          );
        })}
      </ul>

      {editing && (
        <EditRegistrationSheet
          isAr={isAr}
          registration={editing}
          portalName={portalById.get(editing.portal_record_id)?.name ?? ''}
          onClose={() => setEditing(null)}
          onSave={async (draft) => {
            await updateClientRegistration(editing.id, draft);
            setEditing(null);
            await load(true);
            result.say(L(`حفظنا تسجيل «${portalById.get(editing.portal_record_id)?.name ?? ''}».`, `We saved the «${portalById.get(editing.portal_record_id)?.name ?? ''}» registration.`));
          }}
        />
      )}
      {adding && (
        <AddRegistrationSheet
          isAr={isAr}
          portals={addablePortals}
          onClose={() => setAdding(false)}
          onSave={async (input) => {
            await addClientRegistration({ clientId: client.id, ...input });
            setAdding(false);
            await load(true);
            result.say(L(`أضفنا التسجيل في «${portalById.get(input.portalId)?.name ?? ''}».`, `We added the registration in «${portalById.get(input.portalId)?.name ?? ''}».`));
          }}
        />
      )}
    </div>
  );
}

/** A refused save keeps the sheet open with what was typed and says why (W4, lesson 3). */
function useSheetFailure(isAr: boolean) {
  const [failure, setFailure] = useState<{ text: string; attempt: number } | null>(null);
  return {
    failure,
    clear: () => setFailure(null),
    fail: (err: unknown) => setFailure((current) => ({ text: requestFailureText(err, isAr), attempt: (current?.attempt ?? 0) + 1 })),
  };
}

function statusOptions(isAr: boolean, withRegistering: boolean) {
  return REGISTRATION_OUR_STATUSES.filter((s) => withRegistering || s !== 'registering')
    .map((s) => ({ value: s, label: isAr ? STATUS_META[s].ar : STATUS_META[s].en }));
}

function EditRegistrationSheet({ isAr, registration, portalName, onClose, onSave }: {
  isAr: boolean;
  registration: ClientPortalRegistration;
  portalName: string;
  onClose: () => void;
  onSave: (draft: Draft) => Promise<void>;
}) {
  const L = (ar: string, en: string) => (isAr ? ar : en);
  const [draft, setDraft] = useState<Draft>({
    our_status: registration.our_status,
    portal_status: registration.portal_status ?? '',
    portal_ref: registration.portal_ref ?? '',
    notes: registration.notes ?? '',
  });
  const [saving, setSaving] = useState(false);
  const { failure, clear, fail } = useSheetFailure(isAr);
  const save = async () => {
    setSaving(true);
    clear();
    try {
      await onSave(draft);
    } catch (err) {
      console.error('[ClientPortalsTab] save failed:', err instanceof Error ? err.message : String(err));
      fail(err);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Overlay
      open
      onClose={onClose}
      title={L(`تعديل تسجيل «${portalName}»`, `Edit the «${portalName}» registration`)}
      primary={{ label: L('حفظ التسجيل', 'Save registration'), onClick: save, busy: saving }}
      secondary={{ label: L('إلغاء', 'Cancel'), onClick: onClose }}
      closeBlocked={saving}
    >
      <div className="client-tab__form">
        {failure && <FailureBanner message={`${L('لم يُحفظ التعديل.', 'The change was not saved.')} ${failure.text}`} attempt={failure.attempt} onClose={clear} />}
        <ChoiceButtons
          label={L('حالتنا', 'Our status')}
          options={statusOptions(isAr, true)}
          value={draft.our_status}
          onChange={(value) => setDraft({ ...draft, our_status: value as RegistrationOurStatus })}
        />
        <TextField label={L('حالة البوابة (كما تظهر فيها)', 'Portal status (as the portal shows it)')} value={draft.portal_status} onChange={(value) => setDraft({ ...draft, portal_status: value })} hint={L('مثل: مفتوح', 'e.g. Open')} />
        <TextField label={L('رقم العميل في البوابة', "Client's number in the portal")} value={draft.portal_ref} dir="ltr" onChange={(value) => setDraft({ ...draft, portal_ref: value })} />
        <TextField label={L('ملاحظة على هذا التسجيل', 'A note on this registration')} textarea rows={2} value={draft.notes} onChange={(value) => setDraft({ ...draft, notes: value })} />
      </div>
    </Overlay>
  );
}

function AddRegistrationSheet({ isAr, portals, onClose, onSave }: {
  isAr: boolean;
  portals: RegistrationPortal[];
  onClose: () => void;
  onSave: (input: { portalId: string; ourStatus: RegistrationOurStatus; portalStatus: string; portalRef: string; projectName: string; notes: string }) => Promise<void>;
}) {
  const L = (ar: string, en: string) => (isAr ? ar : en);
  const [portalId, setPortalId] = useState(portals[0]?.id ?? '');
  const [ourStatus, setOurStatus] = useState<RegistrationOurStatus>('registered');
  const [portalStatus, setPortalStatus] = useState('');
  const [portalRef, setPortalRef] = useState('');
  const [projectName, setProjectName] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const { failure, clear, fail } = useSheetFailure(isAr);

  const submit = async () => {
    if (!portalId) return;
    setSaving(true);
    clear();
    try {
      await onSave({ portalId, ourStatus, portalStatus, portalRef, projectName, notes });
    } catch (err) {
      console.error('[ClientPortalsTab] add failed:', err instanceof Error ? err.message : String(err));
      fail(err);
    } finally {
      setSaving(false);
    }
  };

  const portalOptions = portals.map((p) => ({ value: p.id, label: p.name }));
  return (
    <Overlay
      open
      onClose={onClose}
      title={L('إضافة تسجيل تمّ خارج التطبيق', 'Add a registration made outside the app')}
      primary={{ label: L('إضافة التسجيل', 'Add registration'), onClick: submit, busy: saving, disabledReason: portalId ? undefined : L('اختر البوابة أولاً.', 'Choose the portal first.') }}
      secondary={{ label: L('إلغاء', 'Cancel'), onClick: onClose }}
      closeBlocked={saving}
    >
      <div className="client-tab__form">
        {failure && <FailureBanner message={`${L('لم يُضف التسجيل.', 'The registration was not added.')} ${failure.text}`} attempt={failure.attempt} onClose={clear} />}
        {portalOptions.length <= 7 ? (
          <ChoiceButtons label={L('البوابة', 'Portal')} options={portalOptions} value={portalId} onChange={setPortalId} />
        ) : (
          <SearchPicker label={L('البوابة', 'Portal')} options={portalOptions} value={portalId} onChange={(value) => setPortalId(value)} recentKey="client-portals.portal" />
        )}
        <ChoiceButtons
          label={L('حالتنا', 'Our status')}
          options={statusOptions(isAr, false)}
          value={ourStatus}
          onChange={(value) => setOurStatus(value as RegistrationOurStatus)}
        />
        <TextField label={L('حالة البوابة (كما تظهر فيها)', 'Portal status (as the portal shows it)')} value={portalStatus} onChange={setPortalStatus} hint={L('مثل: جديد', 'e.g. New')} />
        <TextField label={L('رقم العميل في البوابة', "Client's number in the portal")} value={portalRef} onChange={setPortalRef} dir="ltr" />
        <TextField label={L('المشروع', 'Project')} value={projectName} onChange={setProjectName} />
        <TextField label={L('ملاحظة', 'Note')} textarea rows={2} value={notes} onChange={setNotes} />
      </div>
    </Overlay>
  );
}
