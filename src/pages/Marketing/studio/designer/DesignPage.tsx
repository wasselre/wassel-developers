import { useMemo, useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { AlertCircle, Check } from "lucide-react";
import type { ActionsMenuItem } from "@/components/ui/standard/ActionsMenu";
import { Button } from "@/components/ui/standard/Button";
import { StandardLink } from "@/components/ui/standard/Link";
import { useNarrowScreen } from "@/components/ui/standard/responsive";
import { SearchPicker } from "@/components/ui/standard/SearchPicker";
import { ViewSwitch, viewSwitchTabId } from "@/components/ui/standard/ViewSwitch";
import { useHas } from "@/lib/access/useAccess";
import { useDesignerLive } from "@/lib/studioDesigner/client";
import type { FormatKey } from "@/lib/studioDesigner/core";
import { useMarketingAction as useAct, useMarketingDesignerApi as useDesignerApi, useMarketingSignedUrls, useMarketingWriterApi as useWriterApi, MarketingReadFeedback } from "../../MarketingFeedback";
import { dateText, useStudio } from "../../StudioWorkspace";
import { useLoad } from "../common";
import { StudioCard, StudioFacts, useStudioAccount } from "../pieces";
import { chipTone, DESIGN_STEP, DesignerHead, DesignPreview, formatLabel, IssueList, PURPOSE, Repairs, Verdict, Messages } from "./common";
import { designPlan, type DesignReason } from "./designState";

/** One design: its sizes as drawn and checked, and the decision. Redrawing keeps the words and the profile version. */
export function DesignPage() {
  const s = useStudio();
  const api = useDesignerApi();
  const writer = useWriterApi();
  const phone = useNarrowScreen();
  const { designId = "" } = useParams();
  const q = useLoad(() => api.design(designId), [designId]);
  const profiles = useLoad(() => api.profiles());
  useDesignerLive(["mos_designs"], () => void q.reload());
  const canMake = useHas("marketing", "designer.make");
  const canApprove = useHas("marketing", "designer.approve");
  const { busy, run, feedback, notice } = useAct();
  const [contentId, setContentId] = useState("");
  const [size, setSize] = useState<FormatKey | null>(null);
  const d = q.data;
  const setup = useLoad(() => api.setup());
  const off = setup.data?.enabled === false;
  const pics = useMarketingSignedUrls(useMemo(() => (d?.renders ?? []).map((r) => r.path), [d?.renders]));
  // The approved words it starts from, for the preview before the first drawing. Without them the preview says so.
  const card = useLoad(async () => (d?.card_id ? writer.card(d.card_id) : null), [d?.card_id]).data;
  const account = useStudioAccount();
  const profile = (profiles.data ?? []).find((p) => p.id === d?.profile_id);
  const content = useMemo(() => s.data.content.filter((c) => !d || !c.project_id || c.project_id === d.project_id), [s.data.content, d]);
  const act = (action: string, extra: Record<string, unknown> = {}, done?: string) => run(async () => { await api.act(action, { design_id: designId, ...extra }); await q.reload(); }, done);
  const back = { to: "/m/studio/designer", label: s.text("كل التصاميم", "All designs") };
  const reads = <MarketingReadFeedback reads={[q, profiles, setup, ...(pics.error ? [pics] : [])]} />;
  if (!d) {
    return (
      <><Messages>{feedback}{notice}</Messages>
        <DesignerHead back={back} title={s.text("تصميم", "Design")} />
        {reads}
        {!q.loading && !q.error && !q.denied && q.data === null && <p className="dz-quiet">{s.text("التصميم غير موجود.", "That design was not found.")}</p>}
      </>
    );
  }

  const drawn = d.renders.length > 0;
  const plan = designPlan({ step: d.step, drawn, sent: Boolean(d.content_id), off, canMake, canApprove });
  const reasons: Record<DesignReason, string> = {
    off: s.text("المصمم غير مفعّل لهذه الشركة بعد.", "The designer is not switched on for this company yet."),
    not_drawn: s.text("لم يُرسم بعد.", "It has not been drawn yet."),
    drawing: s.text("يُرسم الآن.", "It is being drawn now."),
    approved: s.text("اعتُمد. أعده للمراجعة أولًا.", "It is approved. Put it back to review first."),
    not_approved: s.text("اعتمد التصميم أولًا.", "Approve the design first."),
    nothing_to_reopen: s.text("لم يُعتمد بعد.", "It is not approved yet."),
  };
  const working = busy ? s.text("جارٍ التنفيذ…", "Working…") : undefined;
  const why = (reason: DesignReason | null | undefined) => (reason ? reasons[reason] : undefined);
  const label = {
    draw: drawn ? s.text("ارسمه من جديد", "Draw it again") : s.text("ارسم التصميم", "Draw the design"),
    approve: s.text("اعتمد التصميم", "Approve the design"), send: s.text("أرسل", "Send"),
  };
  const press = {
    draw: async () => { await act("design_draw", {}, s.text("بدأ الرسم.", "Drawing started.")); },
    approve: async () => { await act("design_approve", {}, s.text("اعتُمد التصميم.", "Design approved.")); },
    send: async () => { await act("design_send", { content_id: contentId }, s.text("أُرسلت المقاسات إلى المحتوى.", "The sizes went to the content item.")); },
  };
  const blocked = {
    draw: why(plan.actions.draw), approve: why(plan.actions.approve),
    send: why(plan.actions.send) ?? (contentId ? undefined : s.text("اختر عنصر محتوى أولًا.", "Choose a content item first.")),
  };
  const main = plan.main && { label: label[plan.main], onClick: press[plan.main], busy: Boolean(busy), disabledReason: blocked[plan.main] };
  // On a phone the main button is in the bottom bar, so its row shows only where the design stands.
  const button = (action: "draw" | "approve" | "send") => (!(action in plan.actions) || (phone && plan.main === action) ? null : (
    <Button tone={plan.main === action ? "main" : "secondary"} busy={Boolean(busy) && plan.main === action} disabled={Boolean(busy)} disabledReason={blocked[action]} onClick={press[action]}>{label[action]}</Button>
  ));
  const menu: ActionsMenuItem[] = [
    ...("redraw" in plan.actions && !(plan.main === "draw" && drawn) ? [{ key: "redraw", label: s.text("ارسمه من جديد", "Draw it again"), onClick: () => void press.draw(), disabledReason: why(plan.actions.redraw) ?? working }] : []),
    ...("reopen" in plan.actions ? [{ key: "reopen", label: s.text("أعده للمراجعة", "Back to review"), onClick: () => void act("design_reopen"), disabledReason: why(plan.actions.reopen) ?? working }] : []),
    ...("archive" in plan.actions ? [{ key: "archive", label: s.text("أرشفة", "Archive"), onClick: () => void act("design_archive", {}, s.text("أُرشف.", "Archived.")), disabledReason: why(plan.actions.archive) ?? working }] : []),
  ];

  const sizes = [...new Set([...d.formats, ...d.renders.map((r) => r.format)])];
  const shownSize = size && sizes.includes(size) ? size : sizes[0]!;
  const render = d.renders.find((r) => r.format === shownSize);
  const words = d.words ?? (card?.draft ? { headline: card.draft.headline, sub: card.draft.sub, benefits: card.draft.benefits, caption: card.draft.caption } : null);
  const step = DESIGN_STEP[d.step];
  const sent = d.content_id && (s.data.content.find((c) => c.id === d.content_id)?.title ?? d.content_id);
  return (
    <><Messages>{feedback}{notice}</Messages>
      <DesignerHead back={back} title={words?.headline || s.text("تصميم لم يُرسم بعد", "A design not drawn yet")}
        tags={[{ key: "step", label: s.ar ? step.ar : step.en, tone: chipTone(step.tone) }]} primary={phone && main ? main : undefined} menu={menu} />
      <div className="dz-page">
        {reads}
        {d.attention && <div className="dz-alert" role="alert"><AlertCircle aria-hidden="true" /><span>{d.attention}</span></div>}
        <div className="dz-record">
          <div className="dz-record__grid">
            <div className="dz-record__phone">
              <StudioCard label={s.text("التصميم في الهاتف", "The design in the phone")} className="dz-side">
                {sizes.length > 1 && (
                  <ViewSwitch id="dz-size" panelId="dz-phone" className="dz-sizes" label={s.text("المقاس", "Size")} value={shownSize} onChange={(next) => setSize(next as FormatKey)}
                    items={sizes.map((f) => ({ key: f, label: formatLabel(f, s.ar) }))} />
                )}
                <div id="dz-phone" role={sizes.length > 1 ? "tabpanel" : undefined} aria-labelledby={sizes.length > 1 ? viewSwitchTabId("dz-size", shownSize) : undefined}>
                  <DesignPreview label={s.text("التصميم في الهاتف", "The design in the phone")} format={shownSize} purpose={d.purpose} account={account}
                    picture={render && pics.urls[render.path] ? { url: pics.urls[render.path]!, alt: words?.headline ?? formatLabel(shownSize, s.ar) } : undefined}
                    words={render ? null : words} caption={words?.caption} cta={card ? card.brief.cta || account.cta : undefined}
                    emptyText={!render ? s.text("لم يُرسم بعد", "Not drawn yet") : pics.error ? s.text("تعذّر فتح الصورة", "The picture could not be opened") : s.text("تُحمَّل الصورة…", "Loading the picture…")} />
                </div>
                {sizes.length === 1 && <p className="dz-sizes__one">{formatLabel(shownSize, s.ar)}</p>}
              </StudioCard>
            </div>
            <div className="dz-record__rest">
              <StudioCard level={2} title={s.text("الخطوات", "The steps")}>
                <ol className="dz-steps">
                  <Step n={1} done={drawn && d.step !== "drawing"} now={d.step === "drawing" || plan.main === "draw"} name={s.text("الرسم والفحص", "Draw and check")}
                    note={d.step === "drawing" ? s.text("يُرسم الآن ويُفحص. تظهر المقاسات هنا حين تنتهي.", "Being drawn and checked. The sizes show here when they are done.") : undefined}>
                    {(!drawn || plan.main === "draw") && d.step !== "drawing" && button("draw")}
                  </Step>
                  <Step n={2} done={d.step === "approved"} now={d.step === "review" && drawn} name={s.text("الموافقة", "Approve")}
                    note={d.step === "approved" ? d.approved_at ? s.text(`اعتُمد ${dateText(d.approved_at, true, true)}`, `Approved ${dateText(d.approved_at, false, true)}`) : undefined
                      : !canApprove ? s.text("يعتمده من لديه صلاحية اعتماد التصاميم.", "Someone who may approve designs decides.") : undefined}>
                    {d.step !== "approved" && button("approve")}
                  </Step>
                  <Step n={3} done={Boolean(d.content_id)} now={d.step === "approved" && !d.content_id} name={s.text("الإرسال إلى المحتوى", "Send it to content")}
                    note={sent ? <>{s.text("أُرسل إلى:", "Sent to:")} <StandardLink tap to={`/m/content/${d.content_id}`}><bdi>{sent}</bdi></StandardLink></> : undefined}>
                    {!(canMake && d.step === "approved") && button("send")}
                    {canMake && d.step === "approved" && (
                      <div className="dz-send">
                        <p className="dz-quiet">{s.text("تُضاف المقاسات ملفاتٍ نهائية لعنصر المحتوى، وتطبّق قاعدة البيانات قواعدها: يجب أن يكون العنصر في خطوة التصميم.", "The sizes are added as the content item's final files, and the database applies its rules: the item must be at its design step.")}</p>
                        <SearchPicker label={s.text("عنصر المحتوى", "The content item")} placeholder={s.text("اختر عنصر محتوى", "Choose a content item")} noRecent value={contentId} disabled={Boolean(busy)} onChange={setContentId}
                          options={content.map((c) => ({ value: c.id, label: `${c.ref} · ${c.title}` }))} />
                        {button("send")}
                      </div>
                    )}
                  </Step>
                </ol>
              </StudioCard>
              <div className="dz-pair">
                <StudioCard level={2} title={drawn || d.words ? s.text("الكلمات المرسومة", "The words drawn") : s.text("الكلمات المعتمدة", "The approved words")}>
                  {words ? (
                    <div className="dz-words" dir="auto">
                      <strong>{words.headline}</strong>
                      {words.sub && <p>{words.sub}</p>}
                      {words.benefits.length > 0 && <ul>{words.benefits.map((b) => <li key={b}>{b}</li>)}</ul>}
                      {words.caption && <p className="dz-caption">{words.caption}</p>}
                    </div>
                  ) : <p className="dz-quiet">{s.text("تظهر الكلمات هنا بعد الرسم.", "The words show here once it is drawn.")}</p>}
                </StudioCard>
                <StudioCard level={2} title={s.text("الفحص والإصلاح", "Checks and fixes")}>
                  {drawn ? d.renders.map((r) => (
                    <div key={r.path} className="dz-check">
                      <div className="dz-check__head"><strong>{formatLabel(r.format, s.ar)}</strong><Verdict verdict={r.verdict} /></div>
                      <IssueList issues={r.issues} />
                      <Repairs repairs={r.repairs} />
                    </div>
                  )) : <p className="dz-quiet">{s.text("يُفحص كل مقاس بعد رسمه.", "Each size is checked after it is drawn.")}</p>}
                </StudioCard>
              </div>
              <StudioCard level={2} title={s.text("التفاصيل", "Details")}>
                <StudioFacts items={[
                  { label: s.text("المشروع", "Project"), value: s.projectName(d.project_id) },
                  { label: s.text("الاستخدام", "Use"), value: s.ar ? PURPOSE[d.purpose].ar : PURPOSE[d.purpose].en },
                  { label: s.text("ملف التصميم", "Design profile"), value: profile ? <>{profile.profile_no} · {s.ar ? profile.name_ar : profile.name_en} · <bdi>v{d.profile_version}</bdi></> : <>— · <bdi>v{d.profile_version}</bdi></> },
                  { label: s.text("آخر تغيير", "Last change"), value: dateText(d.updated_at, s.ar, true) },
                ]} />
              </StudioCard>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

/** One stage with its own action, as the WhatsApp line's stages (P13.S4.6). */
function Step({ n, done, now, name, note, children }: { n: number; done: boolean; now: boolean; name: string; note?: ReactNode; children?: ReactNode }) {
  return (
    <li className="dz-step" data-state={done ? "done" : now ? "now" : undefined} aria-current={now && !done ? "step" : undefined}>
      <span className="dz-step__mark" aria-hidden="true">{done ? <Check /> : n}</span>
      <div className="dz-step__what"><strong>{name}</strong>{note && <span>{note}</span>}</div>
      {children}
    </li>
  );
}
