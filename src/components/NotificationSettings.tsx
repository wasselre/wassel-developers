/**
 * Per-device push notification control, shown on /profile.
 *
 * Per-DEVICE is the important word: a rep who enables this on their iPhone has
 * not enabled it on their laptop, because a push subscription belongs to one
 * browser on one machine. The copy says so, otherwise "I already turned it on"
 * turns into a support conversation.
 *
 * On iOS the button cannot be replaced by an automatic prompt — permission has
 * to be requested from a real user gesture — and push is only delivered once
 * the app has been added to the Home Screen. Both states get their own
 * explanation rather than a generic "not supported".
 */
import { useEffect, useState } from 'react';
import { Bell, BellOff, Loader2, Share, Smartphone, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { LoadingShapes } from '@/components/ui/standard/States';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import MaqsamIncomingSettings from './MaqsamIncomingSettings';
import {MaqsamVoiceControl} from './MaqsamVoicePhone';
import { useAppStore } from '@/stores/appStore';
import {
  disablePush,
  enablePush,
  getPushState,
  isDeviceSubscribed,
  type PushState,
} from '@/lib/push/client';
import {
  loadPushBuiltinSettings,
  savePushBuiltinSettings,
  PUSH_BUILTIN_DEFAULTS,
  type PushBuiltinSettings,
} from '@/lib/push/builtinSettings';
import { useHas } from '@/lib/access/useAccess';

export default function NotificationSettings() {
  const { language, currentUserId, users } = useAppStore();
  const isAr = language === 'ar';

  const canManageAlerts = useHas('technical', 'notifications.manage');

  const [state, setState] = useState<PushState>('unsupported');
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [builtins, setBuiltins] = useState<PushBuiltinSettings>(PUSH_BUILTIN_DEFAULTS);
  const [savingBuiltin, setSavingBuiltin] = useState<keyof PushBuiltinSettings | null>(null);
  const [savingInbox, setSavingInbox] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number; retry?: () => Promise<void> } | null>(null);
  const failed = (message: string, retry?: () => Promise<void>): never => {
    setFailure((previous) => ({ message, retry, attempt: (previous?.attempt ?? 0) + 1 }));
    throw new UserFacingError(message);
  };

  // Active users, sorted by display name — the pool for the WhatsApp inbox
  // fallback picker below.
  const activeUsers = users
    .filter((u) => u.is_active)
    .map((u) => ({ id: u.id, name: (isAr ? u.name_ar : u.name_en) || u.email || u.id }))
    .sort((a, b) => a.name.localeCompare(b.name, isAr ? 'ar' : 'en'));
  const inboxOptions = [{ value: '', label: isAr ? 'بدون (تنبيه معطّل)' : 'None (alert off)' }, ...activeUsers.map((user) => ({ value: user.id, label: user.name }))];
  if (builtins.whatsapp_inbox_user_id && !inboxOptions.some((option) => option.value === builtins.whatsapp_inbox_user_id)) {
    const current = users.find((user) => user.id === builtins.whatsapp_inbox_user_id);
    inboxOptions.push({ value: builtins.whatsapp_inbox_user_id, label: current ? (isAr ? current.name_ar : current.name_en) : (isAr ? 'الاختيار الحالي (غير متاح)' : 'Current selection (unavailable)') });
  }

  useEffect(() => {
    let cancelled = false;
    setChecked(false); setLoadFailed(false);
    void (async () => {
      try {
      const s = getPushState();
      const sub = await isDeviceSubscribed();
      const b = await loadPushBuiltinSettings();
      if (cancelled) return;
      setState(s);
      setSubscribed(sub);
      setBuiltins(b);
      setChecked(true);
      } catch { if (!cancelled) setLoadFailed(true); }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadAttempt]);

  const toggleBuiltin = async (key: keyof PushBuiltinSettings, requested?: boolean): Promise<void> => {
    const next = requested ?? !builtins[key];
    setSavingBuiltin(key);
    // Optimistic, then reverted on failure — an admin must never be left
    // looking at a toggle that says "off" while every rep still gets the alert.
    setBuiltins((prev) => ({ ...prev, [key]: next }));
    const res = await savePushBuiltinSettings({ [key]: next }).catch(() => ({ ok: false }));
    setSavingBuiltin(null);
    if (!res.ok) {
      setBuiltins((prev) => ({ ...prev, [key]: !next }));
      failed(isAr ? 'لم يُحفظ إعداد التنبيه؛ أُعيد الاختيار السابق. أعد المحاولة.' : 'The alert setting was not saved; the previous choice was restored. Try again.', () => toggleBuiltin(key, next));
    }
    setFailure(null);
  };

  const saveInboxUser = async (userId: string | null): Promise<void> => {
    const prev = builtins.whatsapp_inbox_user_id;
    setSavingInbox(true);
    // Optimistic, reverted on failure — same posture as the toggles.
    setBuiltins((p) => ({ ...p, whatsapp_inbox_user_id: userId }));
    const res = await savePushBuiltinSettings({ whatsapp_inbox_user_id: userId }).catch(() => ({ ok: false }));
    setSavingInbox(false);
    if (!res.ok) {
      setBuiltins((p) => ({ ...p, whatsapp_inbox_user_id: prev }));
      failed(isAr ? 'لم يُحفظ مستلم التنبيه؛ أُعيد الاختيار السابق. أعد المحاولة.' : 'The alert recipient was not saved; the previous choice was restored. Try again.', () => saveInboxUser(userId));
    }
    setFailure(null);
  };

  const handleEnable = async () => {
    setBusy(true);
    try {
      const result = await enablePush(currentUserId);
      setState(result.state);
      if (result.ok) {
        setSubscribed(true);
        setFailure(null);
      } else {
        // Surface the reason — a silent no-op here is indistinguishable from
        // success and the rep would sit waiting for alerts that never come.
        failed(isAr ? 'لم تُفعّل الإشعارات. راجع إذن الإشعارات لهذا الجهاز ثم أعد المحاولة.' : 'Notifications were not enabled. Check notification permission on this device, then try again.', result.state === 'denied' ? undefined : handleEnable);
      }
    } catch (reason) {
      if (reason instanceof UserFacingError) throw reason;
      failed(isAr ? 'تعذّر تفعيل الإشعارات. أعد المحاولة.' : 'Could not enable notifications. Try again.', handleEnable);
    } finally {
      setBusy(false);
    }
  };

  const handleDisable = async () => {
    setBusy(true);
    try {
      await disablePush();
      setSubscribed(false);
      setFailure(null);
    } catch {
      failed(isAr ? 'تعذّر إيقاف الإشعارات. أعد المحاولة.' : 'Could not turn off notifications. Try again.', handleDisable);
    } finally {
      setBusy(false);
    }
  };

  const title = isAr ? 'الإشعارات' : 'Notifications';
  const explainer = isAr
    ? 'تنبيهات فورية عند وصول عميل جديد، أو رد أحد العملاء، أو وصول رسالة واتساب جديدة — حتى والتطبيق مغلق.'
    : 'Instant alerts when a new lead arrives, a customer replies, or a new WhatsApp message comes in — even with the app closed.';

  return (
    <div className="card p-4">
      <div className="text-xl text-(--standard-shade) font-bold mb-3">
        {title}
      </div>
      <p className="text-lg text-(--standard-earth) mb-3">{explainer}</p>
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onRetry={failure.retry} onClose={() => setFailure(null)} />}

      {!checked && (loadFailed ? <FailureBanner placement="in-place" attempt={loadAttempt + 1}
        message={isAr ? 'تعذّر قراءة إعدادات الإشعارات. لم يتغير شيء؛ أعد المحاولة.' : 'Could not read notification settings. Nothing changed; try again.'}
        onRetry={() => setLoadAttempt((n) => n + 1)} />
        : <LoadingShapes variant="cards" rows={1} label={isAr ? 'جارٍ تحميل إعدادات الإشعارات' : 'Loading notification settings'} />)}

      {checked && state === 'needs-install' && (
        <div className="flex items-start gap-2 text-sm text-(--standard-earth)">
          <Share size={16} className="mt-0.5 shrink-0 text-copper" />
          <div>
            <div className="font-bold">
              {isAr ? 'أضف التطبيق إلى الشاشة الرئيسية أولاً' : 'Add the app to your Home Screen first'}
            </div>
            <div className="text-sm text-(--standard-earth) mt-1">
              {isAr
                ? 'في متصفح Safari: زر المشاركة ← «إضافة إلى الشاشة الرئيسية». ثم افتح التطبيق من الأيقونة وفعّل الإشعارات من هنا. لا يعمل هذا في متصفح Chrome على الآيفون.'
                : 'In Safari: Share → "Add to Home Screen". Then open the app from the icon and enable notifications here. This does not work in Chrome on iPhone.'}
            </div>
          </div>
        </div>
      )}

      {checked && state === 'unconfigured' && (
        <div className="text-sm text-(--standard-earth)">
          {isAr ? 'الإشعارات غير مهيأة في هذه النسخة.' : 'Push is not configured in this build.'}
        </div>
      )}

      {checked && state === 'unsupported' && (
        <div className="flex items-start gap-2 text-sm text-(--standard-earth)">
          <Smartphone size={16} className="mt-0.5 shrink-0" />
          <span>
            {isAr
              ? 'هذا المتصفح لا يدعم الإشعارات.'
              : 'This browser does not support push notifications.'}
          </span>
        </div>
      )}

      {checked && state === 'denied' && (
        <div className="text-sm text-(--standard-earth)">
          <div className="font-bold">{isAr ? 'الإشعارات محظورة' : 'Notifications are blocked'}</div>
          <div className="text-sm text-(--standard-earth) mt-1">
            {isAr
              ? 'تم رفض الإذن سابقاً. لا يمكن طلبه مرة أخرى من داخل التطبيق — فعّله من إعدادات الجهاز: الإعدادات ← الإشعارات ← وصل.'
              : 'Permission was denied earlier and cannot be re-requested from inside the app. Enable it in device settings: Settings → Notifications → وصل.'}
          </div>
        </div>
      )}

      {checked && (state === 'default' || state === 'granted') && (
        <div className="flex items-center gap-3 flex-wrap">
          {subscribed ? (
            <>
              <span className="inline-flex items-center gap-1.5 text-sm text-(--standard-earth)">
                <Bell size={15} className="text-copper" />
                {isAr ? 'مفعّلة على هذا الجهاز' : 'Enabled on this device'}
              </span>
              <Button tone="secondary" onClick={handleDisable} disabled={busy}>
                {busy && <Loader2 size={14} className="animate-spin" />}
                <BellOff size={14} />
                {isAr ? 'إيقاف' : 'Turn off'}
              </Button>
            </>
          ) : (
            <Button tone="secondary" onClick={handleEnable} disabled={busy || !currentUserId}>
              {busy ? <Loader2 size={14} className="animate-spin" /> : <Bell size={14} />}
              {isAr ? 'تفعيل الإشعارات على هذا الجهاز' : 'Enable on this device'}
            </Button>
          )}
        </div>
      )}

      {checked && (state === 'default' || state === 'granted' || state === 'denied') && (
        <p className="text-sm text-(--standard-earth) mt-3">
          {isAr
            ? 'الإعداد خاص بكل جهاز على حدة — فعّله على كل جهاز تريد أن تصلك عليه التنبيهات.'
            : 'This setting is per device — enable it on each device you want alerts on.'}
        </p>
      )}

      {/* Built-in notification switches — WORKSPACE-WIDE, so admin only. Turning
          one off silences it for every rep, which is the point: it exists so a
          hand-built workflow rule can replace a built-in without both firing. */}
      {checked && canManageAlerts && (
        <div className="mt-4 pt-3 border-t border-sand/25 space-y-3">
          <div className="flex items-start gap-2">
            <ShieldAlert size={14} className="mt-0.5 shrink-0 text-copper" />
            <div>
              <div className="text-sm font-bold text-(--standard-earth)">
                {isAr ? 'التنبيهات الجاهزة (لكل الفريق)' : 'Built-in alerts (whole team)'}
              </div>
              <div className="text-sm text-(--standard-earth) mt-0.5">
                {isAr
                  ? 'هذه التنبيهات مدمجة في النظام وتصل إلى مستشار المبيعات المسؤول. أوقف أحدها إذا أنشأت قاعدة تنبيه خاصة بك لنفس الحالة في «سير العمل» — وإلا سيصل تنبيهان لنفس الحدث.'
                  : 'These are built into the system and go to the assigned sales consultant. Switch one off if you build your own Notification rule for the same event in Workflows — otherwise the same event sends two alerts.'}
              </div>
            </div>
          </div>

          {(
            [
              {
                key: 'hot_lead_enabled' as const,
                ar: 'عميل جديد — اتصل خلال 5 دقائق',
                en: 'New lead — call within 5 minutes',
              },
              {
                key: 'customer_replied_enabled' as const,
                ar: 'العميل رد — دورك الآن',
                en: 'Customer replied — your turn',
              },
              {
                key: 'whatsapp_inbound_enabled' as const,
                ar: 'رسالة واتساب جديدة',
                en: 'New WhatsApp message',
              },
            ]
          ).map((row) => (
            <label
              key={row.key}
              className="flex min-h-11 items-center justify-between gap-3 cursor-pointer text-sm"
            >
              <span className="text-(--standard-earth)">{isAr ? row.ar : row.en}</span>
              <span className="flex items-center gap-2 shrink-0">
                {savingBuiltin === row.key && (
                  <Loader2 size={13} className="animate-spin text-(--standard-earth)" />
                )}
                <input
                  type="checkbox"
                  checked={builtins[row.key]}
                  disabled={savingBuiltin !== null}
                  onChange={() => { void toggleBuiltin(row.key).catch(() => undefined); }}
                  className="w-4 h-4 accent-copper"
                />
              </span>
            </label>
          ))}

          {/* Inbox fallback for the WhatsApp built-in. A new inbound message is
              normally sent to the client's assigned Sales Consultant. When the
              chat has no assigned rep (unlinked, or a client with no follow-up
              yet), it would otherwise notify nobody — this routes it here. */}
          <div className="pt-2 mt-1 border-t border-sand/20">
            <div className="text-sm font-bold text-(--standard-earth)">
              {isAr
                ? 'صندوق واتساب غير المُسند'
                : 'Unassigned WhatsApp inbox'}
            </div>
            <div className="text-sm text-(--standard-earth) mt-0.5 mb-1.5">
              {isAr
                ? 'رسالة واتساب جديدة من محادثة بلا مستشار مبيعات مُسنَد (محادثة غير مرتبطة بعميل، أو عميل بلا متابعة بعد) تُرسَل لهذا الشخص. المحادثات المُسندة تصل لمستشارها كالمعتاد. اترك الخيار فارغًا لتعطيل هذا التنبيه.'
                : 'A new WhatsApp message from a chat with no assigned Sales Consultant (an unlinked chat, or a client with no follow-up yet) is sent to this person. Assigned chats still reach their consultant as usual. Leave unset to disable this alert.'}
            </div>
            <div className="flex items-center gap-2">
              {inboxOptions.length <= 7 ? <ChoiceButtons label={isAr ? 'صندوق واتساب غير المُسند' : 'Unassigned WhatsApp inbox'}
                value={builtins.whatsapp_inbox_user_id ?? ''} onChange={(value) => { if (value !== (builtins.whatsapp_inbox_user_id ?? '')) void saveInboxUser(value || null).catch(() => undefined); }}
                options={inboxOptions.map((option) => ({ ...option, disabled: savingInbox }))} />
                : <SearchPicker label={isAr ? 'صندوق واتساب غير المُسند' : 'Unassigned WhatsApp inbox'}
                  value={builtins.whatsapp_inbox_user_id ?? ''} onChange={(value) => { if (value !== (builtins.whatsapp_inbox_user_id ?? '')) void saveInboxUser(value || null).catch(() => undefined); }} disabled={savingInbox} noRecent
                  options={inboxOptions} />}

              {savingInbox && (
                <Loader2 size={14} className="animate-spin text-(--standard-earth) shrink-0" />
              )}
            </div>
          </div>
        </div>
      )}
      <MaqsamIncomingSettings />
      <MaqsamVoiceControl />
    </div>
  );
}
