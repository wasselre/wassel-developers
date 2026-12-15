import { Tabs } from '@/components/ui/standard/Tabs';
import { EngagementSettings } from "./engagement/EngagementSettings";
import { marketingSafeError } from './MarketingFeedback';
import { MarketingButton } from './StandardControls';
import { MarketingPageTitle } from './StandardControls';
import { useState } from "react";
import { InstagramConnection } from './InstagramConnection';
import { StudioMetaConnection } from './StudioMetaConnection';
import { AdSettingsCard } from "./paidAds/AdSettingsCard";
import type { PaidAdsApi } from "@/lib/paidAds/client";
import { WriterSettingsCard } from "./studio/WriterSettingsCard";
import { DesignerSettingsCard } from "./studio/designer/DesignerSettingsCard";
import { useHas } from "@/lib/access/useAccess";
import WorkspacesSettings from "@/pages/Settings/Workspaces/WorkspacesSettings";
import { Link, useSearchParams } from "react-router-dom";
import { Plus, ExternalLink } from "lucide-react";
import { type Preset, type Execution } from "@/lib/marketingOS/app";
import { useStudio, StudioEmpty, Status } from "./StudioWorkspace";
import { PresetEditor } from "./StudioForms";

export function ExecutionCard({ execution }: { execution: Execution }) {
  const s = useStudio();
  const [error, setError] = useState("");
  const labels: Record<string, [string, string]> = {
    meta_structure: [
      "إنشاء الحملة في Meta",
      "Meta campaign creation",
    ],
    meta_ad: ["إنشاء الإعلان المعتمد", "Approved ad creation"],
    organic: ["النشر العضوي", "Organic publication"],
  };
  // A Meta row starts "blocked · meta_not_configured" at final approval and stays so until every ad of that content
  // exists in Meta (app_meta_workflow_service then marks it succeeded): it means approved and not all created in Meta
  // yet, whatever the connection. The card states only that; the old Recheck and Connections settings cannot create
  // it, so they are not offered for it.
  const metaKind = execution.kind === "meta_ad" || execution.kind === "meta_structure";
  const waitingForMeta = metaKind && execution.status === "blocked" && execution.reason === "meta_not_configured";
  const reasons: Record<string, [string, string]> = {
    meta_not_configured: [
      "معتمد، ولم تُنشأ كل إعلاناته في Meta بعد.",
      "Approved. Its ads are not all created in Meta yet.",
    ],
    account_not_connected: [
      "حساب النشر وخدمة النشر غير مربوطين.",
      "The destination account and publishing service are not connected.",
    ],
    creative_revision: [
      "أُلغي هذا الطلب بسبب مراجعة المحتوى.",
      "This request was cancelled for a creative revision.",
    ],
  };
  return (
    <div className="app-card">
      <div className="app-card-top">
        <strong>
          {s.text(...(labels[execution.kind] ?? ["تنفيذ", "Execution"]))}
        </strong>
        <Status
          tone={
            execution.status === "succeeded"
              ? metaKind ? "attention" : "success" // created in Meta but paused: sand, as everywhere else
              : !waitingForMeta && ["blocked", "failed"].includes(execution.status)
                ? "attention"
                : "neutral"
          }
        >
          {waitingForMeta
            ? s.text("بانتظار الإنشاء في Meta", "Waiting for Meta creation")
            : execution.status === "blocked"
            ? s.text("يحتاج إجراء", "Needs attention")
            : execution.status === "succeeded"
              ? execution.kind==='meta_ad'||execution.kind==='meta_structure'?s.text("أُنشئ · متوقف", "Created · paused"):s.text("تم الإنشاء", "Created")
              : execution.status === "cancelled"
                ? s.text("ملغى", "Cancelled")
                : execution.status}
        </Status>
      </div>
      <p className="app-sidebar-note">
        {s.text(
          ...(reasons[execution.reason ?? ""] ?? [
            execution.reason ?? "",
            execution.reason ?? "",
          ]),
        )}
      </p>
      {execution.external_id && (
        <p className="app-inline-code">{execution.external_id}</p>
      )}
      {execution.external_url && (
        <a
          className="app-project"
          href={execution.external_url}
          target="_blank"
          rel="noopener noreferrer"
        >
          {s.text("فتح النتيجة", "Open result")}
          <ExternalLink size={13} />
        </a>
      )}
      {["blocked", "failed"].includes(execution.status) && !waitingForMeta && (
        <div className="app-meta-row" style={{ marginTop: 13 }}>
          <Link className="app-btn" to={s.href("/m/settings")}>
            {s.text("إعدادات الربط", "Connections")}
          </Link>
          <MarketingButton
            className="app-btn"
            disabled={s.busy}
            onClick={async () => {
              try {
                await s.act("execution_retry", { id: execution.id });
                setError(
                  s.text(
                    "فُحص الطلب؛ لا يزال ينتظر ربط الحساب.",
                    "Request checked; it is still waiting for account configuration.",
                  ),
                );
              } catch (e) {
                setError(marketingSafeError(e, s.ar));
              }
            }}
           busy={Boolean(s.busy)}>
            {s.text("إعادة الفحص", "Recheck")}
          </MarketingButton>
        </div>
      )}
      {error && (
        <p className="app-sidebar-note" role="status" style={{ marginTop: 8 }}>
          {error}
        </p>
      )}
    </div>
  );
}
/**
 * The settings gear: each block opens with its own permission. The workspace's tabs
 * (members, roles, teams, workflows, capacity) and the connections stay where they
 * are: Roles decides who holds what, Technical owns the connections.
 */
export function MarketingStudioSettings({ adsApi }: { adsApi?: PaidAdsApi }) {
  const s = useStudio();
  const canConnect = useHas("technical", "connections.manage");
  const canSeeConnections = useHas("technical", "connections.view");
  const canAds = useHas("marketing", "campaigns.view");
  const canManageCampaigns = useHas("marketing", "campaigns.manage");
  const canAi = useHas("technical", "ai.manage");
  const canBrand = useHas("marketing", "studio.brand");
  const canConfigure = useHas("marketing", "workspace.settings.view");
  const canEngagement = useHas("marketing", "engagement.view");
  const [params, setParams] = useSearchParams();
  const views = [
    ...(canAds ? [["ads", s.text("الإعلانات المدفوعة", "Paid ads")]] : []),
    ...(canConfigure ? [["team", s.text("الفريق والأدوار", "Team and roles")]] : []),
    ...(canConnect || canSeeConnections ? [["connections", s.text("الربط", "Connections")]] : []),
    ...(canAi || canBrand ? [["writer", s.text("الكاتب", "The writer")]] : []),
    ...(canAi ? [["designer", s.text("المصمم", "The designer")]] : []),
    ...(canEngagement ? [["engagement", s.text("التفاعل", "Engagement")]] : []),
  ] as [string, string][];
  const asked = params.get("tab");
  const view = views.some(([key]) => key === asked) ? asked : views[0]?.[0];
  const [editing, setEditing] = useState<Preset | null | undefined>(undefined);
  return (
    <>
      <div className="app-section-head">
        <div>
          <MarketingPageTitle>{s.text("إعدادات التسويق", "Marketing settings")}</MarketingPageTitle>
          <p>
            {s.text(
              "إعدادات الإعلانات والفريق والربط والكاتب، في مكان واحد.",
              "Paid ads, the team, connections and the writer, in one place.",
            )}
          </p>
        </div>
      </div>
      {views.length > 0 ? (
        <Tabs label={s.text('أقسام الإعدادات', 'Settings sections')} selectedKey={view ?? ''} onChange={(key) => setParams({ tab: key }, { replace: true })} items={views.map(([key, label]) => ({ key, label, content: null }))} />
      ) : (
        <StudioEmpty title={s.text("لا إعدادات لدورك", "No settings for your role")} description={s.text("يديرها مسؤولو المساحة.", "The workspace's admins manage these.")} />
      )}
      {view === "ads" && (
        <div className="app-stack">
          <AdSettingsCard api={adsApi} />
          <section className="app-card">
            <div className="app-section-head">
              <h3>{s.text("قوالب الحملات", "Campaign presets")}</h3>
              {canManageCampaigns && (
                <MarketingButton className="app-btn" onClick={() => setEditing(null)}>
                  <Plus size={14} />
                  {s.text("قالب جديد", "New preset")}
                </MarketingButton>
              )}
            </div>
            {s.data.presets.map((p) => (
              <div className="app-card-footer" key={p.id}>
                <span>{s.ar ? p.name_ar : p.name_en}</span>
                {canManageCampaigns && (
                  <MarketingButton className="app-btn" onClick={() => setEditing(p)}>
                    {s.text("تعديل", "Edit")}
                  </MarketingButton>
                )}
              </div>
            ))}
          </section>
        </div>
      )}
      {view === "team" && (
        <section className="app-card">
          <h3 className="app-panel-title">
            {s.text("الفريق والأدوار ومسار الإنتاج", "Team, roles & production workflow")}
          </h3>
          <WorkspacesSettings initialKind="marketing" />
        </section>
      )}
      {view === "connections" && (
        <div className="app-stack">
          {/* Connections belong to the Technical workspace. */}
          <InstagramConnection />
          <StudioMetaConnection />
          {s.data.accounts.length > 0 && (
            <section className="app-card">
              <h3>{s.text("حسابات الوجهات", "Destination accounts")}</h3>
              {s.data.accounts.map((a) => (
                <div className="app-comment" key={a.id}>
                  <strong>
                    {a.platform} · {a.handle}
                  </strong>
                  <p>
                    {a.is_connected
                      ? s.text("الحساب مربوط.", "Account connected.")
                      : s.text("غير مربوط", "Not connected")}
                  </p>
                </div>
              ))}
            </section>
          )}
          <section className="app-card">
            <h3>{s.text("الاعتماد والتنفيذ", "Approval & execution")}</h3>
            <p className="app-sidebar-note" style={{ marginTop: 12 }}>
              {s.text(
                "يُحفظ التعليق المؤكد والملفات عند الاعتماد. التعديل بعدها يفتح دورة مراجعة ويلغي الطلبات التي لم تُرسل. النشر والتشغيل لا يحدثان بمجرد الاعتماد.",
                "Approval snapshots the confirmed caption and files. Later edits open a revision and cancel unsent requests. Approval alone does not publish or activate campaigns.",
              )}
            </p>
          </section>
        </div>
      )}
      {view === "writer" && <WriterSettingsCard />}
      {view === "designer" && <DesignerSettingsCard />}
      {view === "engagement" && <EngagementSettings />}
      {editing !== undefined && (
        <PresetEditor
          preset={editing ?? undefined}
          onClose={() => setEditing(undefined)}
        />
      )}
    </>
  );
}
