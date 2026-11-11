import { normalizePhone } from '@/lib/phone';

export function maqsamPortalUrl(sessionUrl: string | null | undefined): string | null {
  try {
    const url = new URL(sessionUrl ?? '');
    return /^https:\/\/portal\.[a-z0-9-]+\.maqsam\.com$/.test(url.origin) && !url.username && !url.password && url.pathname === '/autologin'
      ? `${url.origin}/phone/dialer` : null;
  } catch { return null; }
}

/** The provider website handles the call; the account comes from an authenticated app session. */
export function externalMaqsamCallUrl(raw: string | null | undefined, sessionUrl: string | null | undefined): string | null {
  const portal = maqsamPortalUrl(sessionUrl);
  if (!portal || !raw || !/^[+\d\s().-]+$/.test(raw)) return null;
  const phone = normalizePhone(raw);
  if (!phone || !/^\+[1-9]\d{6,14}$/.test(phone)) return null;
  return `${portal}#autodial=${phone.substring(1)}`;
}
