/**
 * One lease and all original versions/inspection destinations in the current page. Change 3: its stages are always shown
 * with their commands (LeaseStageStrip); change 5: the rent schedule sits on the page. The commands, statuses and
 * permissions are the original ones.
 *
 * P13 (owner approved 7 Dec 2026), a record page (P13.K1), layout only: the header row is TaskPage's (the lease number,
 * its kind, its status tag, «تسجيل دفعة» on a running lease, the edit as the one secondary button and the rest in
 * «إجراءات أخرى»); the schedule's four figures are key-figure boxes; then the main column (the compact stages box with
 * the next step, the current terms, Ejar) and, beside it from 1200 px, the side column: people, the unit, versions,
 * inspections, papers and history; the rent schedule runs full width under both (owner's exception to K1, 8 Dec), and
 * below 1200 px follows the main content. Nothing is dropped (P13.S8): see the review job pm-lease-p13.
 */
import { useFromState, useReturnClose } from "./lease/returnTo";
import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/standard/Button";
import type { Row } from "@/lib/propertyManagement/api";
import {
  HISTORY_ACTIONS,
  KEYS,
  LEASE_STATUS,
  MARKETING,
  OCCUPANCY,
  READINESS,
  VERSION_STATUS,
  word,
} from "@/lib/propertyManagement/labels";
import {
  TaskPage,
  captureTaskPageReturn,
  type TaskPageReturn,
} from "@/components/ui/standard/TaskPage";
import type { ActionsMenuItem } from "@/components/ui/standard/ActionsMenu";
import { ScreenState } from "@/components/ui/standard/States";
import { StatusChip, type StatusTone } from "@/components/ui/standard/Chips";
import { RevealedFailureBanner } from "@/components/ui/standard/FailureBanner";
import { KeyFigures } from "@/components/ui/standard/KeyFigure";
import { ShortList } from "@/components/ui/standard/ShortList";
import { EmptyLine } from "@/components/ui/standard/EmptyLine";
import { HelpButton } from "@/components/ui/standard/HelpButton";
import { money, amountOnly } from "@/components/ui/standard/format";
import { Num } from "@/components/ui/standard/Num";
import { pmPendingDraftKeys, pmRecordReadLost } from "./designScope";
import { usePmLoad } from "./parts";
import { PmCard, pmDay, pmMoment, usePmText } from "./standardPm";
import { LeaseVersionEditor } from "./LeaseVersionEditor";
import { LeaseTermsFacts } from "./LeaseTermsFacts";
import {
  LEASE_ACTION_WORDS,
  LeaseDecision,
  type LeaseAction,
} from "./LeaseDecision";
import InspectionPanel from "./InspectionPanel";
import { RecordPapers } from "./EjarDetailsPapers";
import { useHas } from "@/lib/access/useAccess";
import {
  LeaseStageStrip,
  MOVE_OUT_SINGLE_STEPS,
} from "./lease/LeaseStageStrip";
import {
  LeaseRentSchedule,
  leaseKeyFigures,
  useLeaseSchedule,
} from "./lease/LeaseRentSchedule";
import {
  MOVE_IN_SINGLE_STEPS,
  leaseEndingAction,
  leaseRunning,
  leaseStageAction,
  leaseStages,
} from "./lease/leaseStages";
import { MoveOutTask } from "./lease/MoveOutTask";
import { moveOutOpen, moveOutWaitsFor } from "./lease/moveOut";
import { MoveInTask } from "./lease/MoveInTask";
import { RenewLeaseTask } from "./lease/RenewLeaseTask";
import { EjarReadyTask } from "./lease/EjarReadyTask";
import { LeaseEjarReadiness } from "./lease/LeaseEjarReadiness";
import { renewMenuReason } from "./lease/renew";
import { moveInOpen, moveInWaitsFor } from "./lease/moveIn";
import { cancelledDuesDetail, paidOnSchedule } from "./money/refundReviews";
import { LeasePagesApiContext } from "./lease/leasePagesApi";
import { personHref, leaseHref, unitHref } from "./lease/links";
import "./lease/lease.css";

const statusTone = (status: unknown): StatusTone =>
  status === "active" ? "success" : status === "draft" ? "sand" : "quiet";

export function LeaseRecord({
  id,
  onClose: closeHere,
  onChanged,
  onUnavailable,
  onOpenLease,
  backTo,
}: {
  id: string;
  onClose: () => void;
  onChanged: () => void;
  onUnavailable: () => void;
  /** Opens another lease in Leasing's own record (RN-1: an address change alone leaves this lease on screen). */
  onOpenLease?: (id: string) => void;
  /** UI-REV-1 (owner rule 14): this lease was opened from that lease, so the header's first button goes back to it and says so. */
  backTo?: string;
}) {
  // Close returns to the record the person came from (state.from or ?returnTo=), else the Leasing list as before.
  const onClose = useReturnClose(closeHere);
  const navigate = useNavigate(),
    from = useFromState();
  const openLease = (other: string) => (onOpenLease ? onOpenLease(other) : navigate(leaseHref(other), { state: from }));
  const { t, isAr, language } = usePmText(),
    failure = useRef<unknown>(null),
    position = useRef<TaskPageReturn | null>(null),
    read = usePmLoad(
      async (api) => {
        try {
          const value = await api.lease(id);
          failure.current = null;
          return value;
        } catch (reason) {
          failure.current = reason;
          throw reason;
        }
      },
      [id],
    ),
    history = usePmLoad((api) => api.history("lease", id), [id]),
    [retired, setRetired] = useState(false),
    [needsRead, setNeedsRead] = useState(false),
    [task, setTask] = useState<LeaseAction | "version" | null>(null),
    [inspection, setInspection] = useState<string | null>(null),
    // Move-out in one task («تسليم الوحدة»): it replaces the page, as an inspection does.
    [moveOut, setMoveOut] = useState(false),
    // Move-in in one task («استلام الوحدة»): it replaces the page too.
    [moveIn, setMoveIn] = useState(false),
    // «تجديد العقد» in one task: it replaces the page too.
    [renew, setRenew] = useState(false),
    // «تجهيز العقد لإيجار» in one task: it replaces the page too.
    [ejarReady, setEjarReady] = useState(false),
    // «إدخال رقم إيجار» was opened from inside «استلام الوحدة»: once the number is saved, the task opens again where it was.
    ejarForMoveIn = useRef(false),
    [versionId, setVersionId] = useState<string | null>(null),
    // RV-P13-1: a short list opened past its first five stays open when the person returns from one of its rows, so
    // focus lands back on that row (the record replaces the page while a version or an inspection is open).
    [wide, setWide] = useState<{ versions?: boolean; inspections?: boolean }>(
      {},
    );
  const keepOpen = (list: "versions" | "inspections", index: number) => {
    if (index >= 5) setWide((value) => ({ ...value, [list]: true }));
  };
  // P13.S3.3: the unit is in the label («(ر.س)»), the value a plain amount.
  const plain = (value: unknown) =>
    value === null ||
    value === undefined ||
    value === "" ||
    !Number.isFinite(Number(value))
      ? "—"
      : amountOnly(Number(value));
  const row = retired ? null : read.data;
  // The schedule needs its own key and, as the database does, the rent view.
  const canScheduleKey = useHas("property", "pm.leases.schedule_view"),
    canRentView = useHas("property", "pm.rent.view"),
    canSchedule = canScheduleKey && canRentView;
  // «تسليم الوحدة» is greyed, with who must act, when its first remaining step needs a key this person lacks.
  const pagesApi = useContext(LeasePagesApiContext),
    canEndLease = useHas("property", "pm.leases.approve"),
    canKeys = useHas("property", "pm.leasing.manage"),
    canInspect = useHas("property", "pm.inspections.manage"),
    canStart = canEndLease;
  const canRenew = useHas("property", "pm.leases.renew");
  const canEjarReadiness = useHas("property", "pm.ejar.readiness"),
    canEjarSend = useHas("property", "pm.ejar.send"),
    canEjarReady = canEjarReadiness || canEjarSend;
  // Read here, so the key-figure boxes and the header's «تسجيل دفعة» use the schedule's own figures and task.
  const schedule = useLeaseSchedule(row ?? { id }, canSchedule);
  const retry = async () => {
      await read.retry();
      setRetired(false);
      setNeedsRead(false);
    },
    retire = () => {
      setTask(null);
      setVersionId(null);
      setInspection(null);
      setMoveOut(false);
      setMoveIn(false);
      setRenew(false);
      setEjarReady(false);
      setRetired(true);
      onUnavailable();
    },
    changed = () => {
      setNeedsRead(true);
      void retry().catch(() => undefined);
      onChanged();
    },
    // A version or an inspection replaced the page, which used to read the schedule again on return; it still does.
    changedAway = () => {
      changed();
      if (schedule.registered && canSchedule) void schedule.read.reload();
    };
  useEffect(() => {
    if (
      !retired &&
      read.error &&
      !read.data &&
      pmRecordReadLost(failure.current)
    )
      retire();
  }, [retired, read.error, read.data]);
  if (!row)
    return (
      <TaskPage title={t("تفاصيل العقد", "Lease details")} onClose={onClose}>
        <ScreenState
          status={read.error || retired ? "failed" : "loading"}
          loading={{ variant: "record-body" }}
          failed={{
            message: retired
              ? t(
                  "لم تعد قراءة هذا العقد متاحة.",
                  "This lease is no longer available.",
                )
              : read.error,
            onRetry: retry,
          }}
        >
          {null}
        </ScreenState>
      </TaskPage>
    );
  if (moveOut)
    return (
      <MoveOutTask
        leaseId={id}
        onClose={() => setMoveOut(false)}
        onDone={() => {
          setMoveOut(false);
          changedAway();
        }}
      />
    );
  if (ejarReady)
    return (
      <EjarReadyTask
        leaseId={id}
        onClose={() => {
          setEjarReady(false);
          changedAway();
        }}
      />
    );
  if (renew)
    return (
      <RenewLeaseTask
        leaseId={id}
        onOpenLease={(other) => { setRenew(false); onChanged(); openLease(other); }}
        onClose={() => setRenew(false)}
        onDone={() => {
          setRenew(false);
          changedAway();
        }}
      />
    );
  if (moveIn)
    return (
      <MoveInTask
        leaseId={id}
        onClose={() => setMoveIn(false)}
        onDone={() => {
          setMoveIn(false);
          changedAway();
        }}
        onTypeEjar={() => {
          // The Ejar number is typed on the lease page, in its own dialog. After a successful save the task opens again
          // where it was (its draft is kept in memory; UI-MI-4, owner rule 13); closing the dialog stays on the lease.
          ejarForMoveIn.current = true;
          setMoveIn(false);
          position.current = captureTaskPageReturn();
          setTask("ejar_record");
        }}
      />
    );
  if (inspection)
    return (
      <InspectionPanel
        key={inspection}
        id={inspection}
        onDone={() => {
          setInspection(null);
          changedAway();
        }}
      />
    );
  if (task === "version")
    return (
      <LeaseVersionEditor
        row={row}
        current={read.setData}
        retire={retire}
        onClose={() => setTask(null)}
        onSaved={() => {
          setTask(null);
          changedAway();
        }}
      />
    );
  const versions = (row.versions ?? []) as Row[],
    current = row.current as Row | null,
    states = (row.unit_states ?? {}) as Row,
    shownVersion = versionId ? versions.find((v) => v.id === versionId) : null,
    pendingVersion =
      pmPendingDraftKeys("receipt:lease-version:" + id).length > 0;
  if (shownVersion)
    return (
      <TaskPage
        title={t("شروط نسخة العقد", "Lease version terms")}
        onClose={() => setVersionId(null)}
      >
        <LeaseTermsFacts row={shownVersion} />
      </TaskPage>
    );
  const ending = leaseEndingAction(row),
    pendingAction = (action: LeaseAction) =>
      pmPendingDraftKeys("receipt:lease-decision:" + id + ":" + action).length >
      0,
    endingPending = pendingAction(ending.kind),
    unitId = String(row.pm_unit_id ?? ""),
    editLabel = versions.some((v) =>
      ["draft", "submitted"].includes(String(v.status)),
    )
      ? t("تعديل المسودة", "Edit the draft")
      : t("تعديل العقد (نسخة جديدة)", "Amend (new version)"),
    editWaits = ["ended", "terminated", "cancelled"].includes(
      String(row.status),
    )
      ? t(
          "لا يُعدّل عقد منتهٍ أو ملغى.",
          "A finished or cancelled lease cannot be changed.",
        )
      : !(row.can as Record<string, boolean>)?.manage
        ? t(
            "يحتاج صلاحية إدارة التأجير.",
            "Needs the leasing management permission.",
          )
        : needsRead
          ? t("أعد قراءة العقد أولاً.", "Read the lease again first.")
          : undefined,
    open = (action: LeaseAction) => {
      position.current = captureTaskPageReturn();
      setTask(action);
    },
    openVersion = () => {
      if (task) return;
      position.current = captureTaskPageReturn();
      setTask("version");
    };
  type Item = Row & { id: string };
  const versionItems: Item[] = versions.map((v) => ({
      ...v,
      id: String(v.id),
    })),
    people: Item[] = ((row.tenants ?? []) as Row[]).map((person, i) => ({
      ...person,
      id: String(person.id ?? i),
    })),
    inspections: Item[] = ((row.inspections ?? []) as Row[]).map((i) => ({
      ...i,
      id: String(i.id),
    })),
    events: Item[] = ((history.data ?? []) as Row[]).map((event) => ({
      ...event,
      id: String(event.id),
    })),
    ejar = row.ejar as Row | null;
  // A running lease's everyday job is collecting rent: «تسجيل دفعة» is the header's main button (P1.2) once the schedule
  // is read and allows it. Otherwise the schedule card keeps the button, secondary and greyed with its reason, as before.
  const showSchedule = canSchedule,
    figures =
      showSchedule && schedule.registered && !(schedule.off && !schedule.data),
    headerMain =
      showSchedule &&
      schedule.registered &&
      !!schedule.data &&
      leaseRunning(row) &&
      !needsRead &&
      !task &&
      !schedule.recordWaits &&
      !schedule.recording;
  const jumpToHistory = () => {
    const target = document.getElementById("pm-lease-history-" + id);
    target?.scrollIntoView({ block: "start" });
    target?.focus({ preventScroll: true });
  };
  // Round 1, fix 8: with «تسليم الوحدة» on the stages, its single steps stay one tap away here.
  // Offered only where the one-save move-out is served; elsewhere the single-step commands stay on the stages.
  const handBack =
      !!row &&
      !!pagesApi.moveOut &&
      !!pagesApi.moveOutOptions &&
      moveOutOpen(row),
    handBackWaits = handBack
      ? moveOutWaitsFor(row, {
          end: canEndLease,
          keys: canKeys,
          inspect: canInspect,
        })
      : undefined,
    // «استلام الوحدة»: offered where the one-save move-in is served, while the lease is approved or running and nobody
    // has moved in; its single steps (start, move-in inspection, move-in) stay one tap away under «إجراءات أخرى».
    receive =
      !!row &&
      !!pagesApi.moveIn &&
      !!pagesApi.moveInOptions &&
      moveInOpen(row),
    receiveWaits = receive
      ? moveInWaitsFor(row, {
          start: canStart,
          inspect: canInspect,
          keys: canKeys,
        })
      : undefined,
    taskSteps = [
      ...(handBack ? MOVE_OUT_SINGLE_STEPS : []),
      ...(receive ? MOVE_IN_SINGLE_STEPS : []),
    ],
    singleSteps =
      taskSteps.length && !needsRead
        ? leaseStages(row)
            .flatMap((stage) => stage.actions.map((action) => action.kind))
            .filter((kind) => taskSteps.includes(kind))
            .map((kind) => leaseStageAction(row, kind))
        : [];
  const menu: ActionsMenuItem[] = [
    ...singleSteps.map((action) => ({
      key: "single_" + action.kind,
      label: t(...LEASE_ACTION_WORDS[action.kind]),
      disabledReason: action.available ? undefined : t(...action.waiting!),
      onClick: () => open(action.kind),
    })),
    ...(!needsRead
      ? [
          {
            key: "ending",
            label:
              (endingPending
                ? t("التحقق من الإجراء السابق", "Check the earlier action") +
                  ": "
                : "") + t(...LEASE_ACTION_WORDS[ending.kind]),
            disabledReason:
              endingPending || (ending.available && !needsRead)
                ? undefined
                : t(...ending.waiting!),
            onClick: () => open(ending.kind),
          },
        ]
      : []),
    // «تجديد العقد»: the same tenant from the day after this lease ends (pm.leases.renew); the task says why when it cannot.
    // It stays listed for whoever holds the key, greyed with why when it cannot be used (UI-RN-2).
    ...(canRenew && !!pagesApi.renew && !!pagesApi.renewOptions && !needsRead
      ? [{ key: "renew", label: t("تجديد العقد", "Renew the lease"),
          disabledReason: renewMenuReason(row) ? t(...(renewMenuReason(row) as [string, string])) : undefined,
          onClick: () => { position.current = captureTaskPageReturn(); setRenew(true); } }]
      : []),
    {
      key: "history",
      label: t("سجل التغييرات", "Change history"),
      onClick: jumpToHistory,
    },
    // TaskPage has no refresh slot yet; reading the lease again stays one tap away here. It reads the schedule again too,
    // now that its figures head the page.
    {
      key: "refresh",
      label: t("تحديث", "Refresh"),
      disabledReason: read.loading
        ? t("جارٍ القراءة.", "Reading now.")
        : undefined,
      onClick: () => {
        void retry().catch(() => undefined);
        if (schedule.registered && canSchedule) void schedule.read.reload();
      },
    },
  ];
  // UI-P13-9, owner rule 8: what opens another record is a quiet button with its visible fill, returning here on Close.
  const openRecord = (to: string) => navigate(to, { state: from });
  const unitLink = unitId ? (
    <Button
      tone="quiet"
      className="pm-lease__opener"
      onClick={() => openRecord(unitHref(unitId))}
    >
      {String(row.unit ?? "")}
    </Button>
  ) : (
    String(row.unit ?? "—")
  );
  // The lease this one renews, and its renewal (BW-RN-9): a link for someone who may open it, the number otherwise.
  const leaseLink = (other: Row | null | undefined) =>
    !other ? null : other.id ? (
      <Button tone="quiet" className="pm-lease__opener" onClick={() => openLease(String(other.id))}>
        <bdi>{String(other.number ?? "")}</bdi>
      </Button>
    ) : (
      <bdi>{String(other.number ?? "—")}</bdi>
    );
  const renewalOf = row?.renewal_of as Row | null | undefined,
    renewal = row?.renewal as Row | null | undefined;
  // UI-REV-1: the Back label names the lease it returns to when it is this lease's renewal or the lease it renews.
  const backNumber = [renewalOf, renewal].find((other) => !!other && String(other.id ?? '') === backTo)?.number;
  const backLabel = backNumber ? t('رجوع إلى العقد ', 'Back to lease ') + String(backNumber) : t('رجوع إلى العقد السابق', 'Back to the previous lease');
  const fact = (label: string, value: ReactNode) => (
    <div key={label}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
  return (
    <TaskPage
      title={String(row.number ?? "")}
      kind={t("عقد إيجار", "Lease")}
      onClose={onClose}
      secondary={backTo ? { label: backLabel, onClick: onClose } : undefined}
      resume={position.current}
      tags={[
        {
          key: "status",
          label: word(LEASE_STATUS, String(row.status), isAr),
          tone: statusTone(row.status),
        },
      ]}
      primary={
        headerMain
          ? {
              label: t("تسجيل دفعة", "Record payment"),
              onClick: schedule.record,
            }
          : undefined
      }
      secondaryButton={
        needsRead
          ? undefined
          : pendingVersion
            ? {
                label: t(
                  "التحقق من حفظ النسخة السابقة",
                  "Check the earlier version save",
                ),
                onClick: openVersion,
              }
            : {
                label: editLabel,
                disabledReason: task ? undefined : editWaits,
                onClick: openVersion,
              }
      }
      menu={menu}
    >
      <div className="pm-standard pm-lease">
        {read.error && (
          <RevealedFailureBanner
            placement="in-place"
            message={
              read.error + t(" آخر قراءة ظاهرة.", " The last read is shown.")
            }
            attempt={1}
            onRetry={retry}
          />
        )}
        {needsRead && (
          <p role="status" className="pm-standard__note pm-lease__line">
            {t(
              "تأكد الإجراء. أعد قراءة العقد قبل بدء إجراء جديد.",
              "The action is confirmed. Read the lease again before starting another action.",
            )}
          </p>
        )}
        {figures && (
          <KeyFigures
            label={t("أرقام العقد", "Lease figures")}
            items={leaseKeyFigures(schedule, row, t, language)}
          />
        )}
        {/* P13.K1: MAIN is the next step (the compact stages box), then the current terms and Ejar; SIDE holds people,
            the unit, versions, inspections, papers and history; the schedule runs full width below (owner, 8 Dec). One
            column below 1200 px: MAIN, the schedule, then SIDE (P13.S9.1). */}
        <div className="pm-lease__columns">
          <div className="pm-lease__main">
            <PmCard
              title={t("مراحل العقد", "Lease stages")}
              actions={
                <HelpButton topic={t("مراحل العقد", "Lease stages")}>
                  <p>
                    {t(
                      "انتهاء العقد والخروج مع المفاتيح وإكمال الفحص خطوات مستقلة، و«تسليم الوحدة» ينفّذها مع اقتراح تسوية التأمين في حفظ واحد. و«استلام الوحدة» يفعل مثلها في البداية: بدء العقد وفحص الاستلام وتسليم المفاتيح للمستأجر.",
                      "Ending the contract, moving out with returned keys, and completing the inspection are separate steps; “Hand back the unit” does them, with the deposit proposal, in one save. “Receive the unit” does the same for the start: starting the lease, the move-in inspection and the keys to the tenant.",
                    )}
                  </p>
                </HelpButton>
              }
            >
              <LeaseStageStrip
                row={row}
                frozen={needsRead}
                busy={!!task}
                pending={pendingAction}
                onAction={open}
                moveOutWaiting={handBackWaits ? t(...handBackWaits) : undefined}
                moveInWaiting={receiveWaits ? t(...receiveWaits) : undefined}
                onMoveIn={
                  receive
                    ? () => {
                        position.current = captureTaskPageReturn();
                        setMoveIn(true);
                      }
                    : undefined
                }
                onMoveOut={
                  handBack
                    ? () => {
                        position.current = captureTaskPageReturn();
                        setMoveOut(true);
                      }
                    : undefined
                }
              />
            </PmCard>
            {/* UI-P13-1 recheck (owner exception of 8 Dec moved the schedule below): the current terms and Ejar sit
                under the stages box, so the two columns end near each other and the schedule starts soon after. */}
            {current ? (
              <LeaseTermsFacts
                row={current}
                title={t("النسخة الحالية", "Current version")}
                rentInBox={figures}
                compact
              />
            ) : (
              <EmptyLine
                message={t(
                  "النسخة الحالية: لا توجد نسخة معتمدة بعد.",
                  "Current version: there is no approved version yet.",
                )}
              />
            )}
            <PmCard title={t("إيجار", "Ejar")}>
              {ejar ? (
                <dl className="pm-standard__grid pm-lease__side-facts">
                  {fact(
                    t("رقم إيجار", "Ejar number"),
                    <bdi>{String(ejar.number)}</bdi>,
                  )}
                  {fact(
                    t("المصدر", "Source"),
                    ejar.source === "typed"
                      ? t("مُدخل يدوياً", "Typed")
                      : t("مستورد", "Imported"),
                  )}
                  {fact(
                    t("أدخله", "Entered by"),
                    String((ejar.entered_by as Row | null)?.name ?? "—"),
                  )}
                  {fact(t("في", "On"), pmMoment(ejar.entered_at, language))}
                </dl>
              ) : (
                <EmptyLine
                  message={t(
                    "لم يُسجل رقم إيجار.",
                    "No Ejar number is recorded.",
                  )}
                />
              )}
              {!ejar &&
                canEjarReady &&
                ["draft", "approved"].includes(String(row.status)) && (
                  <LeaseEjarReadiness
                    leaseId={id}
                    version={row.version}
                    onOpen={() => {
                      position.current = captureTaskPageReturn();
                      setEjarReady(true);
                    }}
                  />
                )}
              <p className="pm-standard__note pm-lease__line">
                {t(
                  "غير مؤكد من إيجار؛ لا يوجد ربط بعد.",
                  "Not confirmed by Ejar; there is no connection yet.",
                )}
              </p>
            </PmCard>
          </div>
          <div
            className="pm-lease__side"
            role="group"
            aria-label={t("تفاصيل العقد", "Lease details")}
          >
            <PmCard title={t("الأطراف", "People")}>
              <ShortList
                label={t("الأطراف", "People")}
                items={people}
                itemKey={(p) => p.id}
                empty={
                  <EmptyLine
                    message={t(
                      "لا يوجد أطراف في هذه القراءة.",
                      "There are no people in this read.",
                    )}
                  />
                }
                renderItem={(p) => (
                  <div className="pm-lease__item">
                    <span className="pm-lease__item-main">
                      {p.id ? (
                        <Button
                          tone="quiet"
                          className="pm-lease__opener"
                          onClick={() =>
                            openRecord(
                              personHref(
                                String(p.id),
                                p.role === "tenant" ? "tenant" : "person",
                              ),
                            )
                          }
                        >
                          {String(p.name ?? "")}
                        </Button>
                      ) : (
                        String(p.name ?? "")
                      )}
                    </span>
                    <span className="pm-lease__item-meta">
                      {p.role === "tenant"
                        ? t("مستأجر", "Tenant")
                        : p.role === "guarantor"
                          ? t("ضامن", "Guarantor")
                          : t("ممثل", "Representative")}
                      {p.phone ? (
                        <>
                          {" "}
                          · <bdi>{String(p.phone)}</bdi>
                        </>
                      ) : null}
                    </span>
                  </div>
                )}
              />
            </PmCard>
            <PmCard title={t("الوحدة الآن", "The unit now")}>
              <dl className="pm-standard__grid pm-lease__side-facts">
                {fact(t("الوحدة", "Unit"), unitLink)}
                {fact(
                  t("الإشغال", "Occupancy"),
                  word(OCCUPANCY, String(states.occupancy), isAr),
                )}
                {fact(
                  t("المفاتيح", "Keys"),
                  word(KEYS, String(states.keys_with), isAr),
                )}
                {fact(
                  t("الجاهزية", "Readiness"),
                  word(READINESS, String(states.readiness), isAr),
                )}
                {fact(
                  t("التسويق", "Marketing"),
                  word(MARKETING, String(states.marketing), isAr),
                )}
                {!!row.moved_in_at &&
                  fact(
                    t("سكن في", "Moved in"),
                    pmDay(row.moved_in_at, language),
                  )}
                {!!row.moved_out_at &&
                  fact(
                    t("خرج في", "Moved out"),
                    pmDay(row.moved_out_at, language),
                  )}
                {!!row.ended_on &&
                  fact(t("انتهى في", "Ended"), pmDay(row.ended_on, language))}
                {!!renewalOf && fact(t("تجديد للعقد", "Renewal of"), leaseLink(renewalOf))}
                {!!renewal && fact(t("جُدِّد بالعقد", "Renewed by"), leaseLink(renewal))}
              </dl>
              {!!row.end_reason && (
                <p className="pm-standard__text">{String(row.end_reason)}</p>
              )}
            </PmCard>
            <PmCard title={t("النسخ", "Versions")}>
              <ShortList
                label={t("النسخ", "Versions")}
                items={versionItems}
                limit={wide.versions ? Math.max(versionItems.length, 5) : 5}
                itemKey={(v) => v.id}
                empty={
                  <EmptyLine
                    message={t(
                      "لا توجد نسخ في هذه القراءة.",
                      "There are no versions in this read.",
                    )}
                  />
                }
                renderItem={(v) => (
                  <button
                    type="button"
                    className="pm-lease__open"
                    onClick={() => {
                      keepOpen("versions", versionItems.indexOf(v));
                      position.current = captureTaskPageReturn();
                      setVersionId(v.id);
                    }}
                  >
                    <span className="pm-lease__item-main">
                      {t("النسخة", "Version")}{" "}
                      <bdi>{String(v.version_no ?? "—")}</bdi>
                    </span>
                    <span className="pm-lease__item-meta riyal-label">
                      {pmDay(v.starts_on, language)} ·{" "}
                      {t("الإيجار السنوي (ر.س): ", "Yearly rent (SAR): ")}
                      <Num>{plain(v.annual_rent)}</Num>
                    </span>
                    <StatusChip
                      tone={v.status === "approved" ? "success" : "quiet"}
                    >
                      {word(VERSION_STATUS, String(v.status), isAr)}
                    </StatusChip>
                  </button>
                )}
              />
            </PmCard>
            <PmCard title={t("الفحوصات", "Inspections")}>
              <ShortList
                label={t("الفحوصات", "Inspections")}
                items={inspections}
                limit={wide.inspections ? Math.max(inspections.length, 5) : 5}
                itemKey={(i) => i.id}
                empty={
                  <EmptyLine
                    message={t(
                      "لا توجد فحوصات في هذه القراءة.",
                      "There are no inspections in this read.",
                    )}
                  />
                }
                renderItem={(i) => (
                  <button
                    type="button"
                    className="pm-lease__open"
                    onClick={() => {
                      keepOpen("inspections", inspections.indexOf(i));
                      position.current = captureTaskPageReturn();
                      setInspection(i.id);
                    }}
                  >
                    <span className="pm-lease__item-main">
                      {i.kind === "move_in"
                        ? t("الاستلام", "Move-in")
                        : i.kind === "move_out"
                          ? t("التسليم", "Move-out")
                          : t("دوري", "Routine")}
                    </span>
                    <span className="pm-lease__item-meta">
                      {pmDay(i.started_at, language)}
                    </span>
                    <StatusChip
                      tone={i.status === "completed" ? "success" : "quiet"}
                    >
                      {i.status === "completed"
                        ? t("مكتمل", "Completed")
                        : i.status === "cancelled"
                          ? t("ملغى", "Cancelled")
                          : t("مفتوح", "Open")}
                    </StatusChip>
                  </button>
                )}
              />
            </PmCard>
            <PmCard title={t("الملفات المسجلة", "Recorded files")}>
              <RecordPapers entity="lease" id={id} />
            </PmCard>
            <div
              id={"pm-lease-history-" + id}
              className="pm-lease__anchor"
              tabIndex={-1}
            >
              <PmCard title={t("سجل التغييرات", "Change history")}>
                {history.error && (
                  <RevealedFailureBanner
                    placement="in-place"
                    message={history.error}
                    attempt={1}
                    onRetry={history.retry}
                  />
                )}
                <ScreenState
                  status={
                    !history.data
                      ? history.error
                        ? "failed"
                        : "loading"
                      : "ready"
                  }
                  loading={{ variant: "list" }}
                  failed={{ message: history.error, onRetry: history.retry }}
                >
                  <ShortList
                    label={t("سجل التغييرات", "Change history")}
                    items={events}
                    itemKey={(e) => e.id}
                    empty={
                      <EmptyLine
                        message={
                          history.error
                            ? t(
                                "لم تتوفر قراءة سجل التغييرات.",
                                "Change history could not be read.",
                              )
                            : t(
                                "لا توجد تغييرات في هذه القراءة (حتى 100).",
                                "There are no changes in this read (up to 100).",
                              )
                        }
                      />
                    }
                    renderItem={(e) => (
                      <div className="pm-lease__item">
                        <span className="pm-lease__item-main">
                          {word(HISTORY_ACTIONS, String(e.action), isAr)}
                        </span>
                        <span className="pm-lease__item-meta">
                          {pmMoment(e.at, language)}
                          {(e.actor as Row | null)?.name ? (
                            <> · {String((e.actor as Row).name)}</>
                          ) : null}
                        </span>
                        {!!e.reason && (
                          <span className="pm-lease__item-meta">
                            {String(e.reason)}
                          </span>
                        )}
                        {e.action === "lease_cancelled_dues" &&
                          (() => {
                            const d = cancelledDuesDetail(e.details);
                            return d ? (
                              <span className="pm-lease__item-meta">
                                {t("أُلغي ", "Cancelled ")}
                                <Num>{d.cancelled}</Num>
                                {t("، وبقي ", ", kept ")}
                                <Num>{d.kept}</Num>
                                {t("، والمسدد ", ", paid ")}
                                <Num>{money(d.paid, isAr ? "ar" : "en")}</Num>
                                {t(
                                  " بانتظار مراجعة الاسترداد",
                                  " waiting for refund review",
                                )}
                              </span>
                            ) : null;
                          })()}
                      </div>
                    )}
                  />
                </ScreenState>
              </PmCard>
            </div>
          </div>
        </div>
        {/* Owner decision 8 Dec ("Full width below"), an exception to K1 for this record's schedule only: the rent
            schedule runs full width under the two columns, so every period stays one line (P13.S5.1). */}
        {showSchedule && (
          <LeaseRentSchedule schedule={schedule} headerMain={headerMain} />
        )}
      </div>
      {task && (
        <LeaseDecision
          key={task}
          row={row}
          kind={task}
          paid={schedule.data ? paidOnSchedule(schedule.dues) : null}
          current={read.setData}
          retire={retire}
          onClose={() => {
            ejarForMoveIn.current = false;
            setTask(null);
          }}
          onSaved={(inspectionId) => {
            const backToMoveIn = task === "ejar_record" && ejarForMoveIn.current;
            ejarForMoveIn.current = false;
            setTask(null);
            if (inspectionId) setInspection(inspectionId);
            changed();
            if (backToMoveIn) setMoveIn(true);
          }}
        />
      )}
    </TaskPage>
  );
}
