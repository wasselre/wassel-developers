import type { MouseEvent } from 'react';
import { ArchiveRestore } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import type { AppRecord } from '@/types';
import { normalizePhoneDigits } from '@/lib/haberchat/normalize';
import { useModelsPending } from '@/lib/bootReadiness';
import { getFollowUpTypeConfig } from '@/lib/salesProcess/config';
import { wantsToBuyLine, wantsToBuyReason } from '@/lib/salesProcess/lostReasons';
import { CLIENT_OPTION_STATUS_META, type ClientOptionStatus } from '@/lib/matching/clientOptions';
import { followupChannel } from '@/pages/Sales/lib/myWork';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { formatDate, formatFull, lateWords, toDateValue } from '@/components/ui/standard/dates';
import { moneyShort } from '@/components/ui/standard/format';
import { icons } from '@/components/ui/standard/icons';
import { useStandardLanguage, type StandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { buildClientTimeline, isOverdue, nonEmptyString, type ClientView, type ClientViewCtx } from '../../lib/clientView';
import { nextActionTypeLabel } from '../../lib/lifecycleDisplay';
import { RetiredFacts } from '../retire/RetiredFacts';

/** They land a moment after the first paint (lazyModels.PAINT_DEFERRED_MODEL_NAMES): «loading», never «none». */
const OPTIONS_MODELS = ['client_property_options'];

const TEXT = {
  ar: {
    nextStep: 'الخطوة التالية',
    noNext: 'لا توجد خطوة تالية',
    retired: 'العميل متقاعد',
    retiredWhy: 'لا يظهر في القوائم ولا في الأعداد، ولا تُنشأ له متابعات. أعِد تنشيطه لتعمل معه من جديد.',
    unretire: 'إعادة تنشيط',
    noNextWhy: 'أضف متابعة حتى يظهر هنا ما تفعله مع العميل بعد ذلك.',
    followup: 'متابعة',
    due: (when: string) => `موعدها ${when}`,
    late: 'متأخرة',
    callNow: 'اتصل الآن',
    message: 'راسل على واتساب',
    openFollowup: 'المتابعة التالية',
    afterCall: 'بعد المكالمة',
    recordResult: 'سجّل نتيجة المكالمة',
    newFollowup: 'متابعة جديدة',
    noPhone: 'لا يوجد رقم جوال لهذا العميل.',
    noEdit: 'تحتاج صلاحية تعديل هذا العميل.',
    wants: 'تبحث عن',
    wantsUnknown: 'لم نعرف بعد ما يبحث عنه العميل. ستظهر هنا رغبته عند حفظ تفضيلاته.',
    addPreferences: 'إضافة التفضيلات',
    viewPreferences: 'عرض التفضيلات',
    property: 'عقار',
    or: ' أو ',
    in: 'في',
    budgetRange: (min: string, max: string) => `بميزانية من ${min} إلى ${max}`,
    budgetFrom: (min: string) => `بميزانية من ${min}`,
    budgetTo: (max: string) => `بميزانية حتى ${max}`,
    sent: 'الخيارات وما تم',
    options: 'خيارات العميل',
    optionsLoading: 'جارٍ تحميل الخيارات…',
    noOptions: 'لا توجد خيارات محفوظة بعد. تظهر هنا المشاريع والوحدات المحفوظة لهذا العميل.',
    unnamedOption: 'خيار بدون اسم',
    done: 'آخر ما تم',
    noDone: 'لا يوجد ما تم بعد. ستظهر هنا المتابعات والمواعيد والزيارات.',
    allActivity: 'كل النشاط',
    fullFile: 'الملف الكامل',
    latest: 'آخر نشاط',
    lastActivity: 'آخر نشاط مع العميل',
    never: 'لا يوجد نشاط مسجل بعد.',
    whatsapp: 'آخر رسالة واتساب',
    noChat: 'لا توجد محادثة واتساب محمّلة.',
    sep: '، ',
    upcoming: 'موعد قادم',
    addOption: 'إضافة خيار',
    allOptions: 'كل الخيارات',
    now: 'الآن',
    yesterday: (time: string) => `أمس ${time}`,
  },
  en: {
    nextStep: 'Next step',
    noNext: 'No next step',
    retired: 'This client is retired',
    retiredWhy: 'They are left out of lists and counts, and get no follow-ups. Bring them back to work with them again.',
    unretire: 'Un-retire',
    noNextWhy: 'Add a follow-up so what to do next with this client shows here.',
    followup: 'Follow-up',
    due: (when: string) => `Due ${when}`,
    late: 'Late',
    callNow: 'Call now',
    message: 'Message on WhatsApp',
    openFollowup: 'Next follow-up',
    afterCall: 'After the call',
    recordResult: 'Record the call result',
    newFollowup: 'New follow-up',
    noPhone: 'This client has no mobile number.',
    noEdit: 'You need permission to edit this client.',
    wants: 'Looking for',
    wantsUnknown: 'We do not know yet what this client is looking for. It shows here once their preferences are saved.',
    addPreferences: 'Add preferences',
    viewPreferences: 'View preferences',
    property: 'a property',
    or: ' or ',
    in: 'in',
    budgetRange: (min: string, max: string) => `with a budget of ${min} to ${max}`,
    budgetFrom: (min: string) => `with a budget from ${min}`,
    budgetTo: (max: string) => `with a budget up to ${max}`,
    sent: 'Options and activity',
    options: 'Client options',
    optionsLoading: 'Loading options…',
    noOptions: 'No options saved yet. Projects and units saved for this client appear here.',
    unnamedOption: 'Unnamed option',
    done: 'Latest done',
    noDone: 'Nothing done yet. Follow-ups, appointments and visits appear here.',
    allActivity: 'All activity',
    fullFile: 'Full file',
    latest: 'Latest activity',
    lastActivity: 'Last activity with the client',
    never: 'No activity recorded yet.',
    whatsapp: 'Latest WhatsApp',
    noChat: 'No WhatsApp conversation loaded.',
    sep: ', ',
    upcoming: 'Upcoming appointment',
    addOption: 'Add an option',
    allOptions: 'All options',
    now: 'Just now',
    yesterday: (time: string) => `Yesterday ${time}`,
  },
} as const;

/** An option's status as a chip from the B1.6 pairs: accepted is green, sent or on the shortlist is sand, closed is quiet. */
const OPTION_TONE: Record<ClientOptionStatus, StatusTone> = {
  interested: 'success',
  reserved: 'success',
  presented: 'sand',
  main_focus: 'sand',
  suitable: 'sand',
  not_interested: 'quiet',
  eliminated: 'quiet',
  closed: 'quiet',
};
/** A record's own id or a stored timestamp is not a summary (W5): the timeline falls back to them for records without a name. */
const RAW_VALUE = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)$/i;
const OPTION_ORDER: ClientOptionStatus[] = ['reserved', 'interested', 'presented', 'main_focus', 'suitable', 'not_interested', 'closed', 'eliminated'];

/** Latest WhatsApp conversation summary from already-loaded chats records. */
export function latestChat(ctx: ClientViewCtx, clientId: string, phone: string | null): { preview: string | null; at: string | null } | null {
  const chatsModel = ctx.models.find((m) => m.name === 'chats');
  if (!chatsModel) return null;
  const recs = ctx.records[chatsModel.id] ?? [];
  let hit: AppRecord | null = recs.find((r) => r.data.client_link === clientId) ?? null;
  if (!hit && phone) {
    const target = normalizePhoneDigits(phone);
    if (target.length >= 6) {
      hit = recs.find((r) => {
        const p = normalizePhoneDigits(r.data.phone as string | null | undefined);
        return p.length >= 6 && (p === target || p.endsWith(target) || target.endsWith(p));
      }) ?? null;
    }
  }
  if (!hit) return null;
  const preview = typeof hit.data.last_message_preview === 'string' ? hit.data.last_message_preview : null;
  const at = typeof hit.data.last_message_at === 'string' ? hit.data.last_message_at : null;
  return { preview, at };
}

function arabicCount(amount: number, one: string, two: string, few: string, many: string) {
  if (amount === 1) return one;
  if (amount === 2) return two;
  return `${amount} ${amount >= 3 && amount <= 10 ? few : many}`;
}

/**
 * B6.8: a time in the last two days is relative («قبل ساعتين»، «أمس 9:12 م»); anything older, or still to come, is the
 * full date of B6.3 («الاثنين 16 نوفمبر · 4:30 م»).
 */
export function whenText(iso: string | null | undefined, language: StandardLanguage, now = Date.now()): string | null {
  if (!iso) return null;
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return null;
  const date = new Date(at);
  const full = formatFull(date, new Date(now), language);
  const ago = now - at;
  if (ago < 0 || ago >= 2 * 86_400_000) return full;
  const t = TEXT[language];
  const sameDay = toDateValue(date) === toDateValue(new Date(now));
  if (sameDay) {
    const minutes = Math.floor(ago / 60_000);
    const hours = Math.floor(ago / 3_600_000);
    if (minutes < 1) return t.now;
    if (language === 'en') return hours ? `${hours} hour${hours === 1 ? '' : 's'} ago` : `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
    return `قبل ${hours ? arabicCount(hours, 'ساعة', 'ساعتين', 'ساعات', 'ساعة') : arabicCount(minutes, 'دقيقة', 'دقيقتين', 'دقائق', 'دقيقة')}`;
  }
  if (toDateValue(date) === toDateValue(new Date(now - 86_400_000))) return t.yesterday(full.split(' · ')[1] ?? '');
  return full;
}

/** The client's next appointment still to come (not cancelled or completed), read from the store. */
export function upcomingAppointment(ctx: ClientViewCtx, clientId: string, now = Date.now()): { id: string; at: number } | null {
  const model = ctx.models.find((m) => m.name === 'appointments');
  if (!model) return null;
  const items = buildClientTimeline(ctx, clientId)
    .filter((item) => item.modelName === 'appointments' && item.date && Date.parse(item.date) > now)
    .filter((item) => {
      const status = String((ctx.records[model.id] ?? []).find((r) => r.id === item.id)?.data.appointment_status ?? '');
      return !['cancelled', 'completed'].includes(status);
    })
    .map((item) => ({ id: item.id, at: Date.parse(item.date!) }))
    .sort((a, b) => a.at - b.at);
  return items[0] ?? null;
}

/** The «تبحث عن» sentence (L2.3) from the saved preferences, or null when nothing is known yet. */
export function wantsSentence(view: ClientView, language: StandardLanguage): string | null {
  const t = TEXT[language];
  const unit = view.preferredUnitType.length ? view.preferredUnitType.join(t.or) : null;
  const places = [view.preferredDistrict, view.preferredCity, ...view.locationAreas]
    .filter((place): place is string => !!place)
    .filter((place, index, all) => all.indexOf(place) === index);
  const min = view.budget?.min ?? null;
  const max = view.budget?.max ?? null;
  const budget = min !== null && max !== null
    ? (min === max ? t.budgetTo(moneyShort(max, language)) : t.budgetRange(moneyShort(min, language), moneyShort(max, language)))
    : min !== null ? t.budgetFrom(moneyShort(min, language))
      : max !== null ? t.budgetTo(moneyShort(max, language))
        : null;
  if (!unit && !places.length && !budget) return null;
  return [unit ?? t.property, places.length ? `${t.in} ${places.join(t.sep)}` : null, budget].filter(Boolean).join(' ');
}

/** What the employee wrote with the result that lost this client: the newest one with a loss reason. */
export function lostWords(ctx: ClientViewCtx, clientId: string): string | null {
  const model = ctx.models.find((m) => m.name === 'followups');
  const first = (value: unknown) => String((Array.isArray(value) ? value[0] : value) ?? '');
  const at = (record: AppRecord) => Date.parse(String(record.data.actual_datetime ?? record.created_at)) || 0;
  const [last] = (model ? ctx.records[model.id] ?? [] : [])
    .filter((r) => first(r.data.client_id) === clientId && nonEmptyString(r.data.lost_reason) && r.data.followup_status === 'completed')
    .sort((a, b) => at(b) - at(a));
  return last ? nonEmptyString(last.data.outcome_notes) : null;
}

export interface OverviewActions {
  /** `tel:` for the client's phone, or null without one. */
  phoneHref: string | null;
  onWhatsApp: () => void;
  onOpenFollowup: () => void;
  onNewFollowup: () => void;
  /** Brings a retired client back (the page's own un-retire, with its undo). */
  onUnretire?: () => void;
  onOpenProfile: (section?: string) => void;
  onOpenActivity: () => void;
}

interface OverviewTabProps extends OverviewActions {
  view: ClientView;
  ctx: ClientViewCtx;
  canEdit: boolean;
  /** Draw the latest activity here too: on a phone there is no side column (L2.4). */
  showLatest: boolean;
  now?: number;
}

function openLink(navigate: ReturnType<typeof useNavigate>, href: string) {
  return (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(href);
  };
}

/** The next step card (L2.2): the action, why, how late, one main button, and what to record after a call. */
function NextStep({ view, ctx, canEdit, now, phoneHref, onWhatsApp, onOpenFollowup, onNewFollowup, onUnretire }: Pick<OverviewTabProps, 'view' | 'ctx' | 'canEdit' | 'phoneHref' | 'onWhatsApp' | 'onOpenFollowup' | 'onNewFollowup' | 'onUnretire'> & { now: number }) {
  const language = useStandardLanguage();
  const t = TEXT[language];
  const navigate = useNavigate();
  // An already-booked visit shows here, so nobody books a second one (BW-4).
  const appointment = upcomingAppointment(ctx, view.id, now);
  const appointmentHref = appointment ? `/model/appointments/${appointment.id}` : '';
  const upcoming = appointment && (
    <Link className="client-page__item client-page__upcoming" to={appointmentHref} onClick={openLink(navigate, appointmentHref)}>
      <span className="client-page__item-text">
        <span className="client-page__kicker">{t.upcoming}</span>
        <span className="client-page__item-name"><Num>{formatFull(new Date(appointment.at), new Date(now), language)}</Num></span>
      </span>
      <icons.appointment className="client-page__icon" />
    </Link>
  );
  const followupsModel = ctx.models.find((m) => m.name === 'followups');
  const followup = view.nextFollowupId && followupsModel
    ? (ctx.records[followupsModel.id] ?? []).find((r) => r.id === view.nextFollowupId) ?? null
    : null;
  const storedType = followup ? (Array.isArray(followup.data.followup_type) ? followup.data.followup_type[0] : followup.data.followup_type) : null;
  const typeKey = view.nextActionType ?? nonEmptyString(storedType);
  const hasNext = Boolean(view.nextFollowupId || view.nextActionType);

  // BW-SI1-7: a retired client's next step is to bring them back, never a new follow-up on a hidden client.
  if (view.isRetired) {
    return (
      <section className="client-page__card client-page__next" aria-labelledby="client-next-title">
        <p className="client-page__kicker">{t.nextStep}</p>
        <h2 id="client-next-title" className="client-page__next-title">{t.retired}</h2>
        <p className="client-page__why">{t.retiredWhy}</p>
        <RetiredFacts data={ctx.records[ctx.models.find((m) => m.name === 'clients')?.id ?? '']?.find((r) => r.id === view.id)?.data ?? {}} />
        {onUnretire && (
          <div className="client-page__actions">
            <Button icon={<ArchiveRestore aria-hidden="true" />} disabledReason={canEdit ? undefined : t.noEdit} onClick={onUnretire}>{t.unretire}</Button>
          </div>
        )}
        {upcoming}
      </section>
    );
  }

  if (!hasNext) {
    return (
      <section className="client-page__card client-page__next" aria-labelledby="client-next-title">
        <p className="client-page__kicker">{t.nextStep}</p>
        <h2 id="client-next-title" className="client-page__next-title">{t.noNext}</h2>
        <p className="client-page__why">{t.noNextWhy}</p>
        <div className="client-page__actions">
          <Button icon={<icons.plus />} disabledReason={canEdit ? undefined : t.noEdit} onClick={onNewFollowup}>{t.newFollowup}</Button>
        </div>
        {upcoming}
      </section>
    );
  }

  const config = getFollowUpTypeConfig(typeKey ?? '');
  const title = config ? (language === 'ar' ? config.label_ar : config.label_en) : nextActionTypeLabel(typeKey, language === 'ar') ?? t.followup;
  const why = nonEmptyString(followup?.data.notes) ?? (config ? (language === 'ar' ? config.objective_ar : config.objective_en) : null);
  const dueAt = view.nextActionDueAt ? Date.parse(view.nextActionDueAt) : NaN;
  const late = isOverdue(view, now);
  const lateBy = late && Number.isFinite(dueAt) ? lateWords(now - dueAt, language) : '';
  const channel = followupChannel(typeKey);
  // The channel the follow-up's type names (the same rule as the clients list); anything unknown is a call.
  const main = channel === 'whatsapp'
    ? <Button icon={<icons.whatsapp />} disabledReason={view.phone ? undefined : t.noPhone} onClick={onWhatsApp}>{t.message}</Button>
    : <Button icon={<icons.phone />} disabledReason={phoneHref ? undefined : t.noPhone} onClick={() => { if (phoneHref) window.location.href = phoneHref; }}>{t.callNow}</Button>;

  return (
    <section className={`client-page__card client-page__next${late ? ' client-page__next--late' : ''}`} aria-labelledby="client-next-title">
      <div className="client-page__row">
        <p className="client-page__kicker">{t.nextStep}</p>
        {late
          ? <StatusChip tone="danger">{lateBy ? <Num>{lateBy}</Num> : t.late}</StatusChip>
          : Number.isFinite(dueAt) && <span className="client-page__meta"><Num>{t.due(formatFull(new Date(dueAt), new Date(now), language))}</Num></span>}
      </div>
      <h2 id="client-next-title" className="client-page__next-title">{title}</h2>
      {why && <p className="client-page__why" dir="auto">{why}</p>}
      <div className="client-page__actions">{main}</div>
      {view.nextFollowupId && (
        <div className="client-page__after">
          {channel === 'call' && <p className="client-page__kicker">{t.afterCall}</p>}
          <Button tone="secondary" icon={<icons.tasks />} onClick={onOpenFollowup}>{channel === 'call' ? t.recordResult : t.openFollowup}</Button>
        </div>
      )}
      {upcoming}
    </section>
  );
}

/** Last activity and the latest WhatsApp: the computer side column, or the end of the phone overview (L2.4). */
export function LatestActivity({ view, ctx, onWhatsApp, now = Date.now() }: { view: ClientView; ctx: ClientViewCtx; onWhatsApp: () => void; now?: number }) {
  const language = useStandardLanguage();
  const t = TEXT[language];
  const chat = latestChat(ctx, view.id, view.phone);
  const last = whenText(view.lastActivityAt, language, now);
  return (
    <section className="client-page__card" aria-labelledby="client-latest-title">
      <h2 id="client-latest-title" className="client-page__kicker">{t.latest}</h2>
      <p className="client-page__line">
        <span className="client-page__label">{t.lastActivity}</span>
        <span className="client-page__value">{last ? <Num>{last}</Num> : t.never}</span>
      </p>
      {chat ? (
        <button type="button" className="client-page__chat" onClick={onWhatsApp}>
          <span className="client-page__chat-head">
            <icons.whatsapp className="client-page__icon" />
            <span>{t.whatsapp}</span>
            {chat.at && <span className="client-page__meta"><Num>{whenText(chat.at, language, now) ?? ''}</Num></span>}
          </span>
          {chat.preview && <span className="client-page__chat-text" dir="auto">{chat.preview}</span>}
        </button>
      ) : <p className="client-page__empty">{t.noChat}</p>}
    </section>
  );
}

/**
 * The client page's first screen on SPEC L2: the next step, what they want («تبحث عن»), then what was sent or done.
 * Everything here is read from what the store already holds; it saves nothing itself.
 */
export default function OverviewTab({ view, ctx, canEdit, showLatest, now = Date.now(), phoneHref, onWhatsApp, onOpenFollowup, onNewFollowup, onUnretire, onOpenProfile, onOpenActivity }: OverviewTabProps) {
  const language = useStandardLanguage();
  const t = TEXT[language];
  const isAr = language === 'ar';
  const navigate = useNavigate();
  const optionsPending = useModelsPending(OPTIONS_MODELS);
  const optionsModel = ctx.models.find((m) => m.name === 'client_property_options');
  const options = (optionsModel ? ctx.records[optionsModel.id] ?? [] : [])
    .filter((r) => r.data.client_id === view.id)
    .sort((a, b) => OPTION_ORDER.indexOf(String(a.data.status ?? 'suitable') as ClientOptionStatus) - OPTION_ORDER.indexOf(String(b.data.status ?? 'suitable') as ClientOptionStatus));
  // What was done: the options are listed above and the open next step is the card at the top, so neither repeats here.
  const recent = buildClientTimeline(ctx, view.id, { excludeModelNames: ['client_property_options'] })
    .filter((item) => item.id !== view.nextFollowupId && !(item.date && Date.parse(item.date) > now))
    .slice(0, 3);
  const wants = wantsSentence(view, language);
  const saidNo = wantsToBuyReason(view);
  const words = saidNo && lostWords(ctx, view.id);
  const lostOn = saidNo && view.lostAt && Number.isFinite(Date.parse(view.lostAt)) ? new Date(view.lostAt) : null;

  return (
    <div className="client-page__overview">
      {saidNo && (
        <section className="client-page__card client-page__note" data-wants-to-buy="">
          <p className="client-page__sentence">{wantsToBuyLine(saidNo, language)}</p>
          {words && <p className="client-page__note-words" dir="auto">{words}</p>}
          {lostOn && <p className="client-page__meta"><Num>{formatDate(toDateValue(lostOn), new Date(now), language)}</Num></p>}
        </section>
      )}
      <NextStep view={view} ctx={ctx} canEdit={canEdit} now={now} phoneHref={phoneHref} onWhatsApp={onWhatsApp} onOpenFollowup={onOpenFollowup} onNewFollowup={onNewFollowup} onUnretire={onUnretire} />

      <section className="client-page__card" aria-labelledby="client-wants-title">
        <h2 id="client-wants-title" className="client-page__kicker">{t.wants}</h2>
        {wants
          ? <p className="client-page__sentence">{wants}</p>
          : <p className="client-page__empty">{t.wantsUnknown}</p>}
        <div className="client-page__actions">
          <Button tone="quiet" onClick={() => onOpenProfile('preferences')}>{!wants && canEdit ? t.addPreferences : t.viewPreferences}</Button>
        </div>
      </section>

      <section className="client-page__card" aria-labelledby="client-sent-title">
        <h2 id="client-sent-title" className="client-page__kicker">{t.sent}</h2>
        <h3 className="client-page__subtitle">{t.options}{!optionsPending && options.length > 0 && <> · <Num>{options.length}</Num></>}</h3>
        {optionsPending
          ? <p className="client-page__empty" role="status">{t.optionsLoading}</p>
          : options.length
            ? (
              <ul className="client-page__list">
                {options.slice(0, 5).map((option) => {
                  const status = String(option.data.status ?? 'suitable') as ClientOptionStatus;
                  const meta = CLIENT_OPTION_STATUS_META[status];
                  const source = option.data.source_type === 'unit' ? 'units' : option.data.source_type === 'market_listing' ? 'market_listings' : 'all_projects';
                  const href = `/model/${source}/${String(option.data.source_id)}`;
                  return (
                    <li key={option.id}>
                      <Link className="client-page__item" to={href} onClick={openLink(navigate, href)}>
                        <span className="client-page__item-name" dir="auto">{String(option.data.source_name || t.unnamedOption)}</span>
                        <StatusChip tone={OPTION_TONE[status] ?? 'quiet'}>{meta ? (isAr ? meta.ar : meta.en) : status}</StatusChip>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )
            : <p className="client-page__empty">{t.noOptions}</p>}
        {!optionsPending && (canEdit || options.length > 0) && (
          <div className="client-page__actions">
            {canEdit && <Button tone="quiet" icon={<icons.plus />} onClick={() => onOpenProfile('options')}>{t.addOption}</Button>}
            {options.length > 0 && (
              <Button tone="quiet" onClick={() => onOpenProfile('options')}>
                {t.allOptions}{options.length > 5 && <> · <Num>{options.length}</Num></>}
              </Button>
            )}
          </div>
        )}

        <h3 className="client-page__subtitle">{t.done}</h3>
        {recent.length
          ? (
            <ul className="client-page__list">
              {recent.map((item) => (
                <li key={`${item.modelName}-${item.id}`}>
                  <Link className="client-page__item" to={item.href} onClick={openLink(navigate, item.href)}>
                    <span className="client-page__item-text">
                      <span className="client-page__item-name" dir="auto">{item.typeLabel}{item.status ? ` · ${item.status}` : ''}</span>
                      {item.summary && !RAW_VALUE.test(item.summary) && <span className="client-page__item-summary" dir="auto">{item.summary}</span>}
                    </span>
                    <span className="client-page__meta"><Num>{whenText(item.date, language, now) ?? ''}</Num></span>
                  </Link>
                </li>
              ))}
            </ul>
          )
          : <p className="client-page__empty">{t.noDone}</p>}
        <div className="client-page__actions">
          <Button tone="quiet" icon={<icons.activity />} onClick={onOpenActivity}>{t.allActivity}</Button>
        </div>
      </section>

      {showLatest && <LatestActivity view={view} ctx={ctx} onWhatsApp={onWhatsApp} now={now} />}

      <div className="client-page__full">
        <Button tone="secondary" icon={<icons.fileText />} onClick={() => onOpenProfile()}>{t.fullFile}</Button>
      </div>
    </div>
  );
}
