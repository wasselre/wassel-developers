import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { QrCode, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import './whatsappLines.css';
import { getWahaSessionState, restartWahaSession, createWahaSession, getWahaQrBlob, requestWahaPairingCode, stopWahaPairing, WahaClientError, type WahaSessionState } from '@/lib/waha/client';
import { whatsappStructure } from '@/lib/whatsappSetup/config';
import { pairingDecision, safePairingCode } from '@/lib/whatsappSetup/pairing';
import WahaPairingHelp from './WahaPairingHelp';

/**
 * Admin card: live WAHA session status + in-app re-pairing.
 *
 * States and what the admin sees:
 *   WORKING       → green pill + connected number; a Restart button for the
 *                   rare "connected but misbehaving" case.
 *   FAILED/STOPPED→ red pill + explicit Link phone action.
 *   SCAN_QR_CODE  → phone-code linking with QR fallback. Each attempt ends
 *                   after two minutes; a retry requires an explicit action.
 *   STARTING      → spinner pill.
 *
 * Polling: 5s while a pairing attempt is active, 20s when idle. The QR blob
 * is fetched with the auth header (the endpoint is admin-only), so a plain
 * <img src> can't be used — object URLs are created and revoked here.
 *
 * Since 2026-10-05 this IS the number's card on Settings › WhatsApp numbers:
 * `children` carries the number's own controls (default / operations badges,
 * rename, hide), so one number is one card instead of a status card plus a
 * settings row. `highlight` outlines the default number.
 */
export default function WahaConnectionCard({
  session, label, phone, highlight = false, children, allowCreate = false,
}: {
  session: string;
  label?: string;
  phone?: string;
  highlight?: boolean;
  children?: ReactNode;
  allowCreate?: boolean;
}) {
  const isAr = useAppStore((s) => s.language === 'ar');
  const addToast = useAppStore((s) => s.addToast);

  const [state, setState] = useState<WahaSessionState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [missingSession, setMissingSession] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [pairingMethod, setPairingMethod] = useState<'qr' | 'code'>('code');
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const pairingStarted = useRef(0);
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const qrUrlRef = useRef<string | null>(null);
  const wasWorkingRef = useRef<boolean | null>(null);

  const setQr = useCallback((url: string | null) => {
    if (qrUrlRef.current) URL.revokeObjectURL(qrUrlRef.current);
    qrUrlRef.current = url;
    setQrUrl(url);
  }, []);

  const refreshStatus = useCallback(async () => {
    try {
      const st = await getWahaSessionState(session);
      setState(st);
      setError(null);
      setMissingSession(false);
      // Announce transitions into/out of WORKING once (not on first load).
      if (wasWorkingRef.current !== null && wasWorkingRef.current !== (st.status === 'WORKING')) {
        addToast(
          st.status === 'WORKING'
            ? (useAppStore.getState().language === 'ar' ? 'تم الاتصال بواتساب بنجاح' : 'WhatsApp connected')
            : (useAppStore.getState().language === 'ar' ? 'انقطع اتصال واتساب' : 'WhatsApp disconnected'),
          st.status === 'WORKING' ? 'success' : 'error',
        );
      }
      wasWorkingRef.current = st.status === 'WORKING';
      return st;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      setMissingSession(err instanceof WahaClientError && err.status === 404);
      console.error('[WahaConnectionCard] status fetch failed:', err);
      return null;
    }
  }, [session, addToast]);

  const refreshQr = useCallback(async () => {
    try {
      const blob = await getWahaQrBlob(session);
      setQr(URL.createObjectURL(blob));
    } catch (err) {
      // QR can become unavailable when status changes during the request.
      // Never restart automatically in response to a failed QR fetch.
      console.error('[WahaConnectionCard] QR fetch failed:', err);
      setQr(null);
    }
  }, [session, setQr]);

  // Status poll: fast while pairing, slow when idle.
  useEffect(() => {
    if (!whatsappStructure.pairingEnabled || pairing) return;
    void refreshStatus();
    const id = setInterval(() => void refreshStatus(), 20000);
    return () => clearInterval(id);
  }, [refreshStatus, pairing]);

  // One bounded attempt. A failed/expired link needs an explicit retry;
  // automatic restarts can amplify refusals or invalidate a code mid-entry.
  useEffect(() => {
    if (!pairing) {
      setQr(null);
      setPairingCode(null);
      return;
    }
    let cancelled = false;
    let inFlight = false;
    let qrFetchedAt = 0;
    const tick = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        const st = await refreshStatus();
        if (cancelled) return;
        const decision = pairingDecision(st?.status ?? 'UNKNOWN', pairingStarted.current, Date.now());
        if (decision === 'connected') { setPairing(false); return; }
        if (decision === 'expired' || decision === 'failed') {
          setPairing(false);
          setError(useAppStore.getState().language === 'ar' ? 'انتهت محاولة الربط. تأكد من جاهزية الهاتف ثم أعد المحاولة.' : 'Linking ended. Check the phone before trying again.');
          // stop keeps the credentials; it never logs out or deletes history.
          await stopWahaPairing(session).catch(() => {
            setError(useAppStore.getState().language === 'ar' ? 'تعذر التأكد من إيقاف المحاولة. تحقق من حالة الخادم قبل إعادة المحاولة.' : 'Could not confirm that linking stopped. Check the server before retrying.');
          });
          return;
        }
        if (st?.status === 'SCAN_QR_CODE' && pairingMethod === 'qr' && Date.now() - qrFetchedAt >= 15000) {
          await refreshQr();
          qrFetchedAt = Date.now();
        }
      } finally { inFlight = false; }
    };
    void tick();
    const id = setInterval(() => void tick(), 5000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [pairing, pairingMethod, refreshStatus, refreshQr, session, setQr]);

  // Revoke the last object URL on unmount.
  useEffect(() => () => { if (qrUrlRef.current) URL.revokeObjectURL(qrUrlRef.current); }, []);

  const startPairing = async () => {
    setBusy(true);
    try {
      const next = allowCreate && missingSession ? await createWahaSession(session) : await restartWahaSession(session);
      setState(next);
      pairingStarted.current = Date.now();
      setPairingCode(null);
      setPairingMethod('code');
      setPairing(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      addToast(msg, 'error');
      console.error('[WahaConnectionCard] restart failed:', err);
    } finally {
      setBusy(false);
    }
  };

  // Restarting a WORKING session briefly disconnects it; if the stored login is invalid it lands on SCAN_QR_CODE and
  // needs a re-scan. It asks first, in the standard confirmation (P3.2, P3.4), then does what it always did.
  const [confirmRestart, setConfirmRestart] = useState(false);
  const restartConnected = async () => {
    setBusy(true);
    try {
      setState(await restartWahaSession(session));
      pairingStarted.current = Date.now();
      setPairing(true); // rolls into the QR flow automatically if needed
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      addToast(msg, 'error');
      console.error('[WahaConnectionCard] restart failed:', err);
    } finally {
      setBusy(false);
    }
  };

  const stopPairing = async () => {
    setBusy(true);
    try { setState(await stopWahaPairing(session)); setPairing(false); }
    catch (err) { addToast(err instanceof Error ? err.message : 'Unable to stop linking', 'error'); }
    finally { setBusy(false); }
  };
  const requestCode = async () => {
    setBusy(true);
    try {
      const result = await requestWahaPairingCode(session);
      setPairingCode(safePairingCode(result.code));
    } catch (err) { addToast(err instanceof Error ? err.message : 'Unable to request a code', 'error'); }
    finally { setBusy(false); }
  };

  const status = state?.status ?? null;
  const working = status === 'WORKING';
  const title = label || (isAr ? 'اتصال واتساب (الخادم)' : 'WhatsApp Connection (server)');

  if (!whatsappStructure.pairingEnabled) return <div className="wa-live"><div className="wa-card__head"><div className="wa-card__title"><WifiOff aria-hidden="true" /><h3>{title}</h3></div></div>
    <p className="wa-card__line">{isAr ? 'الربط غير مفعّل بعد. لا يجري الاتصال بخادم واتساب.' : 'Pairing is not enabled yet. No WhatsApp gateway is being contacted.'}</p>{children}</div>;

  const linkReason = busy || status || (allowCreate && missingSession) ? undefined
    : (isAr ? 'انتظر حتى تُقرأ حالة الخادم' : 'Wait until the server status is read');
  return (
    <div className={`wa-live${highlight ? ' wa-live--highlight' : ''}`}>
      <div className="wa-card__head">
        <div className="wa-card__title">{working ? <Wifi aria-hidden="true" /> : <WifiOff aria-hidden="true" />}<h3>{title}</h3></div>
        <StatusPill status={status} error={error} isAr={isAr} />
        <div className="wa-card__tools">
          {working ? (
            <Button tone="secondary" icon={<RefreshCw />} busy={busy} onClick={() => setConfirmRestart(true)}>{isAr ? 'إعادة تشغيل' : 'Restart'}</Button>
          ) : pairing ? (
            <Button tone="secondary" busy={busy} onClick={stopPairing}>{isAr ? 'إيقاف الإقران' : 'Stop pairing'}</Button>
          ) : (
            <Button icon={<QrCode />} busy={busy} disabledReason={linkReason} onClick={startPairing}>{isAr ? 'ربط الهاتف' : 'Link phone'}</Button>
          )}
        </div>
      </div>
      <p className="wa-card__line">
        {working && state?.me
          ? (isAr
              ? <>متصل كـ {state.me.pushName ?? ''} (<bdi dir="ltr">{state.me.id.replace('@c.us', '')}</bdi>)</>
              : <>Connected as {state.me.pushName ?? ''} (<bdi dir="ltr">{state.me.id.replace('@c.us', '')}</bdi>)</>)
          : <>{phone && <><bdi dir="ltr">{phone}</bdi> · </>}{isAr ? 'إذا توقف إرسال الرسائل فالربط انقطع: اربط الهاتف من جديد من هنا.' : 'If messages stop sending, the link dropped: link the phone again from here.'}</>}
      </p>
      {error && <p role="alert" className="wa-banner wa-banner--danger">{error}</p>}

      {children && <div className="wa-live__children">{children}</div>}

      {pairing && (
        <WahaPairingHelp isAr={isAr} phone={phone} method={pairingMethod} code={pairingCode}
          qrUrl={status === 'SCAN_QR_CODE' ? qrUrl : null} busy={busy} canRequestCode={status === 'SCAN_QR_CODE'}
          onMethod={method => { setPairingMethod(method); setQr(null); setPairingCode(null); }} onRequestCode={requestCode}/>
      )}
      <ConfirmAction open={confirmRestart} onClose={() => setConfirmRestart(false)}
        title={isAr ? 'إعادة تشغيل الاتصال؟' : 'Restart the connection?'}
        consequence={isAr ? 'إعادة التشغيل تقطع الاتصال لثوانٍ، وقد تتطلب إعادة مسح رمز QR إذا كان الربط منتهياً.' : 'Restarting briefly disconnects the session and may require re-scanning the QR if the login expired.'}
        actionLabel={isAr ? 'إعادة التشغيل' : 'Restart'}
        onConfirm={async () => { setConfirmRestart(false); await restartConnected(); }} />
    </div>
  );
}

/** The live status as a standard chip (P11.1): green only for connected, red for down (B1.6). */
function StatusPill({ status, error, isAr }: { status: string | null; error: string | null; isAr: boolean }) {
  let tone: StatusTone = 'quiet';
  let label = isAr ? 'جارٍ التحقق…' : 'Checking…';
  if (error) {
    tone = 'danger';
    label = isAr ? 'تعذر الوصول للخادم' : 'Server unreachable';
  } else if (status === 'WORKING') {
    tone = 'success';
    label = isAr ? 'متصل' : 'Connected';
  } else if (status === 'SCAN_QR_CODE') {
    tone = 'sand';
    label = isAr ? 'بانتظار مسح QR' : 'Waiting for QR scan';
  } else if (status === 'STARTING') {
    tone = 'sand';
    label = isAr ? 'جارٍ التشغيل…' : 'Starting…';
  } else if (status === 'FAILED' || status === 'STOPPED') {
    tone = 'danger';
    label = isAr ? 'منقطع' : 'Disconnected';
  } else if (status) {
    label = status;
  }
  return <StatusChip tone={tone}>{label}</StatusChip>;
}
