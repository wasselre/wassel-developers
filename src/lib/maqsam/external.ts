import binding from '../../../config/maqsam.json' with { type: 'json' };
import { normalizePhone } from '@/lib/phone';

export const maqsamPortalUrl = `${binding.portalOrigin}/phone/dialer`;

/** The existing Maqsam website handles the call; no app API or login token. */
export function externalMaqsamCallUrl(raw: string | null | undefined): string | null {
  if (!raw || !/^[+\d\s().-]+$/.test(raw)) return null;
  const phone = normalizePhone(raw);
  if (!phone || !/^\+[1-9]\d{6,14}$/.test(phone)) return null;
  return `${maqsamPortalUrl}#autodial=${phone.substring(1)}`;
}
