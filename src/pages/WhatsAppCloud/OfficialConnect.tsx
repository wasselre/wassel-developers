// The Connect button for an official line, with one short line under it only when Wassel's readiness check says
// something on Wassel's side would stop the connection (owner, 6 Dec 2026: the full readiness card left the page).
import { useEffect, useState } from 'react';
import { useHas } from '@/lib/access/useAccess';
import { loadOfficialReadiness } from '@/lib/whatsappCloud/client';
import type { Readiness } from '@/lib/whatsappCloud/readiness';
import { useAppStore } from '@/stores/appStore';
import OfficialSignupButton from './OfficialSignupButton';

/** One plain line when a readiness item is missing or not working; nothing while it is unknown or only waiting. */
export function signupBlocker(readiness: Readiness | null, ar: boolean): string | null {
  if (!readiness) return null;
  const blocked = readiness.items.some((item) => item.key !== 'switches' && (item.state === 'missing' || item.state === 'failed') && !item.detail?.needs_settings);
  if (!blocked) return null;
  return ar ? 'قد لا يكتمل الربط الآن: ينقص جزء من تجهيز شركتك لدى وصل. اطلب من دعم وصل إكماله.'
    : 'Connecting may not finish yet: part of your company’s setup at Wassel is missing. Ask Wassel support to finish it.';
}

/** Reads the readiness check (Technical whatsapp.official.connect, as the server requires) and returns the line. */
export function useSignupBlocker(load: () => Promise<Readiness> = loadOfficialReadiness): string | null {
  const ar = useAppStore((state) => state.language === 'ar');
  const allowed = useHas('technical', 'whatsapp.official.connect');
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  useEffect(() => {
    if (!allowed) return;
    let alive = true;
    // A check that cannot run blocks nothing: the button still tries, and Meta's answer says what went wrong.
    void load().then((value) => { if (alive) setReadiness(value); }).catch(() => undefined);
    return () => { alive = false; };
  }, [allowed, load]);
  return signupBlocker(readiness, ar);
}

export default function OfficialConnect({ onConnected }: { onConnected?: () => void }) {
  const blocker = useSignupBlocker();
  return <OfficialSignupButton onConnected={onConnected} blocker={blocker} />;
}
