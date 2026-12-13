import { useEffect, useRef, useState } from 'react';
import { StatusChip } from '@/components/ui/standard/Chips';
import { formatDate, toDateValue } from '@/components/ui/standard/dates';
import { RevealedFailureBanner } from '@/components/ui/standard/FailureBanner';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SelectField } from '@/components/ui/standard/SelectField';
import { arabicCount, type ArabicNoun } from '@/lib/arabicCount';
import { unitTitleById } from '@/lib/projects/unitTitle';
import { useAppStore } from '@/stores/appStore';
import { loadMovePeople, loadMoveSummary, moveFailure, moveRequest, salePeople, saveMove, type MoveClient, type MoveDeal, type MoveFailure, type MovePerson, type MoveSummary } from '@/lib/appSales/ownerMove';
import './ChangeOwnerWindow.css';

const TASKS: ArabicNoun = { one: 'مهمة مفتوحة', two: 'مهمتان مفتوحتان', few: 'مهام مفتوحة', many: 'مهمة مفتوحة', other: 'مهمة مفتوحة', zero: 'لا مهام مفتوحة' };
const CANCELLED: ArabicNoun = { one: 'حجز ملغي واحد لم تُسوَّ أمواله', two: 'حجزان ملغيان لم تُسوَّ أموالهما', few: 'حجوزات ملغاة لم تُسوَّ أموالها', many: 'حجزاً ملغياً لم تُسوَّ أموالها', other: 'حجز ملغي لم تُسوَّ أموالها' };
const HANDOVER: ArabicNoun = { one: 'بيعة واحدة لم تُسلَّم وحدتها', two: 'بيعتان لم تُسلَّم وحدتاهما', few: 'بيعات لم تُسلَّم وحداتها', many: 'بيعة لم تُسلَّم وحداتها', other: 'بيعة لم تُسلَّم وحداتها' };

const TEXT = {
  ar: {
    title: 'تغيير المسؤول', now: 'المسؤول الآن', nobody: 'لا أحد', employee: 'المسؤول الجديد', choose: 'اختر المسؤول الجديد أولاً.', reading: 'نحسب ما سينتقل…',
    moves: 'ما سينتقل', tasks: 'مهام مفتوحة', appointments: 'مواعيد قادمة', messages: 'رسائل مجدولة', replies: 'ردود بانتظار', late: (n: number) => `${n} متأخرة`,
    tasksOf: (n: number) => arabicCount(n, TASKS), away: (until: string) => `في إجازة حتى ${until}`,
    stays: (name: string) => `المكالمات والزيارات والمبيعات السابقة تبقى لدى ⁨${name}⁩.`,
    line: (name: string) => `هذا العميل يراسل رقم ⁨${name}⁩ الخاص أيضاً. رسائله هناك يرد عليها المسؤول الجديد.`,
    duty: 'الرد المنتظر يبقى مع المناوب الآن.',
    deals: 'الحجوزات المفتوحة', sale: 'تُحتسب البيعة لـ', saleHint: 'يعمل المسؤول الجديد على الحجز في الحالتين. ما تم تأكيده يبقى محسوباً كما هو.', saleNow: (name: string) => `تُحتسب الآن لـ⁨${name}⁩.`,
    unit: (unit: string) => `الوحدة ⁨${unit}⁩`, draft: 'طلب حجز', confirmed: 'حجز مؤكد',
    cancelled: (n: number) => `ينتقل أيضاً: ${arabicCount(n, CANCELLED)}.`, handover: (n: number) => `ينتقل أيضاً: ${arabicCount(n, HANDOVER)}.`,
    move: 'نقل العميل', cancel: 'إلغاء', saving: 'انتظر حتى ينتهي النقل.',
    noPeople: 'لا يوجد موظف مبيعات آخر يمكن نقل العميل إليه.',
    failures: {
      changed: 'لم يُنقل شيء: تغيّر هذا العميل. حدّثنا الملخص، راجعه ثم انقل.', unavailable: 'لم يُنقل شيء: لم يعد هذا الموظف متاحاً. اختر موظفاً آخر.',
      denied: 'لم يُنقل شيء: ليست لديك صلاحية تغيير مسؤول هذا العميل. اطلبها من مدير مساحة العمل.', failed: 'لم نتأكد من النقل. اختيارك ما زال هنا. أعد المحاولة، ولن يُنقل العميل مرتين.',
      load: 'تعذّر تحميل البيانات. لم يتغير شيء. أعد المحاولة.',
    },
  },
  en: {
    title: 'Change owner', now: 'Now with', nobody: 'Nobody', employee: 'New employee', choose: 'Choose the new employee first.', reading: 'Counting what will move…',
    moves: 'What will move', tasks: 'Open tasks', appointments: 'Coming appointments', messages: 'Planned messages', replies: 'Waiting replies', late: (n: number) => `${n} late`,
    tasksOf: (n: number) => (n === 1 ? '1 open task' : `${n} open tasks`), away: (until: string) => `On leave until ${until}`,
    stays: (name: string) => `Past calls, visits and sales stay with ⁨${name}⁩.`,
    line: (name: string) => `This client also writes to ⁨${name}⁩’s own number. The new employee answers there.`,
    duty: 'The waiting reply stays with the person on duty now.',
    deals: 'Open deals', sale: 'The sale counts for', saleHint: 'The new employee works on the deal either way. What is already confirmed stays counted as it is.', saleNow: (name: string) => `It counts for ⁨${name}⁩ now.`,
    unit: (unit: string) => `Unit ⁨${unit}⁩`, draft: 'Requested', confirmed: 'Confirmed',
    cancelled: (n: number) => `Also moves: ${n} cancelled ${n === 1 ? 'deal' : 'deals'} with money still to settle.`, handover: (n: number) => `Also moves: ${n} sold ${n === 1 ? 'deal' : 'deals'} not handed over yet.`,
    move: 'Move the client', cancel: 'Cancel', saving: 'Wait until the move is done.',
    noPeople: 'There is no other sales employee to move this client to.',
    failures: {
      changed: 'Nothing was moved: this client changed. The summary is up to date now. Look again, then move.', unavailable: 'Nothing was moved: this employee is no longer available. Choose somebody else.',
      denied: 'Nothing was moved: you don’t have permission to change this client’s owner. Ask your workspace manager.', failed: 'We couldn’t confirm the move. Your choice is still here. Try again; the client won’t be moved twice.',
      load: 'The details could not be loaded. Nothing changed. Try again.',
    },
  },
} as const;

type Failure = { attempt: number; kind: MoveFailure | 'load' };

/** One client to another employee: who, what will move, and who each open deal's sale counts for. */
export function ChangeOwnerWindow({ clientId, ownerId, ownerName, onClose, onMoved }: {
  clientId: string;
  ownerId: string | null;
  ownerName: string | null;
  onClose: () => void;
  onMoved: (employee: string) => void;
}) {
  const lang = useStandardLanguage();
  const t = TEXT[lang];
  const [people, setPeople] = useState<MovePerson[] | null>(null);
  const [to, setTo] = useState('');
  const [summary, setSummary] = useState<MoveSummary | null>(null);
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const press = useRef<{ key: string; reference: string } | null>(null);
  const fail = (kind: Failure['kind']) => setFailure((last) => ({ attempt: (last?.attempt ?? 0) + 1, kind }));

  useEffect(() => {
    let live = true;
    loadMovePeople().then((list) => { if (live) setPeople(list); }, () => { if (live) fail('load'); });
    return () => { live = false; };
  }, [reload]);
  useEffect(() => {
    setSummary(null);
    if (!to) return undefined;
    let live = true;
    loadMoveSummary([clientId], to).then((next) => { if (live) setSummary(next); }, (error) => { if (live) fail(moveFailure(error) === 'failed' ? 'load' : moveFailure(error)); });
    return () => { live = false; };
  }, [clientId, to, reload]);

  const nameOf = (id: string | null) => {
    const person = id ? summary?.people[id] : undefined;
    return person ? (lang === 'ar' ? person.name_ar : person.name_en) || person.name_en : t.nobody;
  };
  const client = summary?.clients[0] ?? null;
  const others = (people ?? []).filter((person) => person.user_id !== ownerId);
  const request = client ? moveRequest(client, chosen) : null;

  const move = async () => {
    if (!client || !request || busy) return;
    const key = JSON.stringify(request);
    if (press.current?.key !== key) press.current = { key, reference: crypto.randomUUID() };
    setBusy(true);
    setFailure(null);
    try {
      await saveMove([request], press.current.reference);
      onMoved(nameOf(client.to));
    } catch (error) {
      const kind = moveFailure(error);
      setBusy(false);
      fail(kind);
      if (kind === 'unavailable') setTo('');
      if (kind === 'changed' || kind === 'unavailable') setReload((n) => n + 1);
    }
  };

  return (
    <Overlay open onClose={onClose} title={t.title} closeBlocked={busy} closeDisabledReason={busy ? t.saving : undefined}
      primary={{ label: t.move, onClick: move, busy, disabledReason: to ? (request ? undefined : t.reading) : t.choose }}
      secondary={{ label: t.cancel, onClick: onClose, disabledReason: busy ? t.saving : undefined }}>
      <div className="change-owner" aria-busy={!!to && !summary}>
        {failure && (
          <RevealedFailureBanner message={t.failures[failure.kind]} attempt={failure.attempt} onClose={() => setFailure(null)}
            onRetry={failure.kind === 'failed' ? move : failure.kind === 'load' ? () => { setFailure(null); setReload((n) => n + 1); } : undefined} />
        )}
        <p className="change-owner__line change-owner__line--now">{t.now}: <strong><bdi>{ownerName ?? t.nobody}</bdi></strong></p>
        {people && !others.length ? <p className="change-owner__line">{t.noPeople}</p> : (
          <SelectField label={t.employee} value={to} disabled={busy || !people} onChange={(next) => { setTo(next); setChosen({}); setFailure(null); }}
            options={others.map((person) => ({
              value: person.user_id,
              label: (lang === 'ar' ? person.name_ar : person.name_en) || person.name_en,
              group: person.away_until ? t.away(formatDate(toDateValue(new Date(person.away_until)), new Date(), lang)) : t.tasksOf(person.open_tasks),
            }))} />
        )}
        {client && <WhatMoves client={client} from={ownerName} t={t} />}
        {client && <Deals client={client} chosen={chosen} disabled={busy} nameOf={nameOf} t={t} onChoose={(deal, person) => setChosen((now) => ({ ...now, [deal]: person }))} />}
      </div>
    </Overlay>
  );
}

type Text = typeof TEXT[keyof typeof TEXT];

function WhatMoves({ client, from, t }: { client: MoveClient; from: string | null; t: Text }) {
  const late = client.tasks.filter((task) => task.late).length;
  const replies = client.replies.filter((reply) => reply.moves).length;
  const facts: [string, number][] = [[t.tasks, client.tasks.length], [t.appointments, client.appointments.length], [t.messages, client.series.length + client.messages.length], [t.replies, replies]];
  return (
    <section className="change-owner__section">
      <h3>{t.moves}</h3>
      <dl className="change-owner__facts">
        {facts.map(([label, count]) => (
          <div key={label}><dt>{label}</dt><dd><Num>{String(count)}</Num>{label === t.tasks && late > 0 && <span className="change-owner__late"> · {t.late(late)}</span>}</dd></div>
        ))}
      </dl>
      {from && <p className="change-owner__line">{t.stays(from)}</p>}
      {client.old_line && from && <p className="change-owner__warning">{t.line(from)}</p>}
      {replies < client.replies.length && <p className="change-owner__line">{t.duty}</p>}
    </section>
  );
}

function Deals({ client, chosen, disabled, nameOf, t, onChoose }: {
  client: MoveClient; chosen: Record<string, string>; disabled: boolean; nameOf: (id: string | null) => string; t: Text; onChoose: (deal: string, person: string) => void;
}) {
  // The unit's one name on staff screens; its number alone while the units are not loaded.
  const isAr = useStandardLanguage() === 'ar';
  const units = useAppStore((s) => s.records[s.models.find((m) => m.name === 'units')?.id ?? '']);
  const unitOf = (deal: MoveDeal) => (units?.some((unit) => unit.id === deal.unit_id) ? unitTitleById(units, deal.unit_id, isAr) : deal.unit_number && t.unit(deal.unit_number));
  const open = client.deals.filter((deal) => deal.kind === 'open');
  const handover = client.deals.filter((deal) => deal.kind === 'rest' && deal.status === 'sold').length;
  const cancelled = client.deals.filter((deal) => deal.kind === 'rest' && deal.status !== 'sold').length;
  if (!client.deals.length) return null;
  return (
    <section className="change-owner__section">
      {open.length > 0 && <><h3>{t.deals}</h3><p className="change-owner__line">{t.saleHint}</p></>}
      {open.map((deal) => (
        <div key={deal.id} className="change-owner__deal">
          <div className="change-owner__deal-head">
            <span>{[unitOf(deal), deal.project_name].filter(Boolean).join(' · ')}</span>
            <StatusChip tone="sand">{deal.status === 'confirmed' ? t.confirmed : t.draft}</StatusChip>
          </div>
          <SelectField label={t.sale} value={chosen[deal.id] ?? client.to} disabled={disabled} onChange={(person) => onChoose(deal.id, person)}
            options={salePeople(client, deal).map((id) => ({ value: id, label: nameOf(id) }))} />
          {/* Somebody other than the deal's employee has it from an earlier move. */}
          {deal.sale_for !== deal.employee && <p className="change-owner__line">{t.saleNow(nameOf(deal.sale_for))}</p>}
        </div>
      ))}
      {handover > 0 && <p className="change-owner__line">{t.handover(handover)}</p>}
      {cancelled > 0 && <p className="change-owner__line">{t.cancelled(cancelled)}</p>}
    </section>
  );
}
