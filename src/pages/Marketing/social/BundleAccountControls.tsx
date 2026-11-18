import { useEffect, useRef, useState } from "react";
import { ConfirmAction } from "@/components/ui/standard/ConfirmAction";
import { instagramRequest, type SocialPlatform } from "@/lib/marketingOS/instagram";
import { useStudio } from "../StudioWorkspace";

interface Account {
  accountId: string | null;
  selectedId: string | null;
  reconnectInPlace?: boolean;
  targets: { id: string; label: string }[];
}

export function BundleAccountControls({ platform, refresh }: {
  platform: SocialPlatform;
  refresh: () => Promise<void>;
}) {
  const { text } = useStudio();
  const [account, setAccount] = useState<Account | null>(null);
  const [returnState] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get("setup") === platform ? params.get("setup_state") : null;
  });
  const pendingReturn = useRef(returnState);
  const [expanded, setExpanded] = useState(Boolean(returnState));
  const [returnNotice, setReturnNotice] = useState(false);
  const [instagramMethod, setInstagramMethod] = useState<"INSTAGRAM" | "FACEBOOK">("INSTAGRAM");
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [confirming, setConfirming] = useState(false);
  const [target, setTarget] = useState("");
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!expanded) return;
    let current = true;
    setAccount(null);
    const state = pendingReturn.current;
    const remembered = state && sessionStorage.getItem(`social-publishing-return-${platform}`);
    if (state && state !== remembered) {
      pendingReturn.current = null;
      clearReturnUrl();
      setError("return_expired");
      return;
    }
    instagramRequest<Account>(state ? { action: "bundle_return", platform, state } : { action: "bundle_account", platform })
      .then(next => {
        if (!current) return;
        if (state) {
          pendingReturn.current = null;
          sessionStorage.removeItem(`social-publishing-return-${platform}`);
          clearReturnUrl();
          setReturnNotice(true);
        }
        setAccount(next);
        setTarget(next.selectedId ?? "");
      })
      .catch(err => {
        if (!current) return;
        if (err?.reason === "return_expired") {
          pendingReturn.current = null;
          sessionStorage.removeItem(`social-publishing-return-${platform}`);
          clearReturnUrl();
        }
        setError(err?.reason ?? "load_error");
      });
    return () => { current = false; };
  }, [expanded, platform, reload]);

  async function act(action: "bundle_connect" | "bundle_select" | "bundle_disconnect") {
    if (!account || running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await instagramRequest<{ url?: string; state?: string; returnOrigin?: string }>({
        action, platform, accountId: account.accountId, selectedId: account.selectedId,
        ...(action === "bundle_connect" && platform === "instagram" ? { instagramMethod } : {}),
        ...(action === "bundle_select" ? { channelId: target } : {}),
      });
      if (action === "bundle_connect") {
        if (!result.url || !result.state) throw new Error("Invalid connection response");
        if (result.returnOrigin !== location.origin) {
          setError("canonical_address");
          return;
        }
        sessionStorage.setItem(`social-publishing-return-${platform}`, result.state);
        window.location.assign(result.url);
        return;
      }
      setReload(value => value + 1);
      await refresh();
    } catch (err) {
      const reason = (err as { reason?: string } | null)?.reason;
      setError(reason ?? "operation_error");
    } finally {
      running.current = false;
      setBusy(false);
      setConfirming(false);
    }
  }

  const errors: Record<string, [string, string]> = {
    return_expired: ["انتهت جلسة الربط. حدّث الحالة للمتابعة.", "The connection session expired. Reload the connection to continue."],
    canonical_address: ["افتح التطبيق من عنوان شركتك المعتاد لربط الحساب.", "Open the app at your company's usual address to connect the account."],
    pending_posts: ["احسم حالة المنشورات المعلّقة قبل تغيير الربط.", "Resolve pending posts before changing this connection."],
    account_changed: ["تغيّر الحساب. حدّث حالة الربط وحاول مرة أخرى.", "The account changed. Reload its status and try again."],
    account_removal_pending: ["جارٍ فصل الحساب. تحقّق من حالته قبل ربطه مجدداً.", "The account is being disconnected. Check its status before reconnecting."],
    disconnect_before_connect: ["افصل الحساب الحالي قبل ربطه مجدداً.", "Disconnect the current account before connecting it again."],
    locked_account: ["هذا الحساب محدد في إعدادات الشركة. تواصل مع الدعم لتغييره.", "This account is locked in company settings. Contact support to change it."],
  };
  const message = text(...(errors[error] ?? ["تعذّر إكمال الربط الآن. حدّث الحالة وحاول مرة أخرى.", "Account setup could not be completed. Reload its status and try again."]));

  if (!expanded) return <button type="button" className="app-btn" onClick={() => setExpanded(true)}>
    {text("إدارة ربط النشر", "Manage publishing connection")}
  </button>;

  return <div className="app-stack" aria-busy={busy || (!account && !error)}>
    {error && <>
      <p role="alert">{message}</p>
      <button type="button" className="app-btn" disabled={busy} onClick={() => { setError(""); setReload(value => value + 1); }}>
        {text("تحديث حالة الربط", "Reload connection")}
      </button>
    </>}
    {!account && !error && <p role="status">{text("جارٍ فحص الربط…", "Checking connection…")}</p>}
    {returnNotice && <p role="status">{text("راجع حالة الحساب ووجهة النشر أدناه.", "Check the account and publishing destination below.")}</p>}
    {account && <>
      {!account.selectedId && !account.targets.length && <p role="status">{text("لم يُربط حساب للنشر بعد.", "No publishing account is linked yet.")}</p>}
      {account.targets.length > 0 && <fieldset disabled={busy}>
        <legend>{text("وجهة النشر", "Publishing destination")}</legend>
        {account.targets.map(option => <label key={option.id} className="app-btn">
          <input type="radio" name={`publishing-${platform}`} checked={option.id === target} onChange={() => setTarget(option.id)} />
          {option.label}
        </label>)}
      </fieldset>}
      {account.targets.length > 0 && <button type="button" className="app-btn"
        disabled={busy || !target || target === account.selectedId} onClick={() => void act("bundle_select")}>
        {text("حفظ وجهة النشر", "Save destination")}
      </button>}
      {!account.accountId && platform === "instagram" && <fieldset disabled={busy}>
        <legend>{text("طريقة ربط إنستغرام", "Instagram connection method")}</legend>
        <label className="app-btn"><input type="radio" name="instagram-connection-method" checked={instagramMethod === "INSTAGRAM"} onChange={() => setInstagramMethod("INSTAGRAM")} />
          {text("تسجيل الدخول إلى إنستغرام", "Sign in to Instagram")}
        </label>
        <label className="app-btn"><input type="radio" name="instagram-connection-method" checked={instagramMethod === "FACEBOOK"} onChange={() => setInstagramMethod("FACEBOOK")} />
          {text("الربط عبر صفحة فيسبوك", "Connect through a Facebook Page")}
        </label>
      </fieldset>}
      {!account.accountId && (platform === "facebook" || (platform === "instagram" && instagramMethod === "FACEBOOK")) && <p className="app-muted">
        {text("في شاشة الموافقة، اسمح بالوصول إلى الصفحات والحسابات التي تديرها، ثم اختر وجهة النشر هنا.", "On the consent screen, grant access to the Pages and accounts you manage, then choose the publishing destination here.")}
      </p>}
      {(!account.accountId || account.reconnectInPlace) && <button type="button" className="app-btn" disabled={busy || confirming} onClick={() => void act("bundle_connect")}>
        {account.accountId ? text("إعادة الربط", "Reconnect") : text("ربط الحساب", "Connect account")}
      </button>}
      {account.accountId && !account.reconnectInPlace && <p className="app-muted">
        {text("لإعادة الربط، افصل الحساب الحالي ثم اربطه مجدداً.", "To reconnect, disconnect the current account, then connect it again.")}
      </p>}
      {account.accountId && !confirming && <button type="button" className="app-btn" disabled={busy} onClick={() => setConfirming(true)}>
        {text("فصل الحساب", "Disconnect account")}
      </button>}
      <ConfirmAction
        open={confirming}
        onClose={() => setConfirming(false)}
        title={text("فصل حساب النشر", "Disconnect publishing account")}
        consequence={text("سيُفصل الحساب عن النشر من التطبيق. تبقى المنشورات المنشورة على المنصة.", "This disconnects the account from publishing in the app. Published posts stay on the platform.")}
        actionLabel={text("تأكيد الفصل", "Confirm disconnect")}
        onConfirm={() => act("bundle_disconnect")}
      />
    </>}
  </div>;
}

function clearReturnUrl() {
  const url = new URL(window.location.href);
  url.searchParams.delete("setup");
  url.searchParams.delete("setup_state");
  for (const key of Array.from(url.searchParams.keys())) {
    if (/^(facebook|instagram|tiktok|snapchat|linkedin|twitter)-/.test(key)) url.searchParams.delete(key);
  }
  window.history.replaceState(window.history.state, "", url);
}
