import { isolation, whatsapp } from '../../../config/runtimeBindings.js';

type PairingBinding = {
  application: string; supabaseProjectRef: string; proxyOrigin: string | null;
  salesSession: string; pairingEnabled: boolean;
};

function approved(binding: PairingBinding): boolean {
  return binding.application === 'alkhoyool-os'
    && binding.supabaseProjectRef === isolation.supabaseProjectRef
    && binding.salesSession === 'alkhoyool_sales'
    && binding.pairingEnabled === true;
}

/** Pairing only. The handler independently checks the active administrator and registry. */
export function whatsappPathEnabled(path: string, binding: PairingBinding = whatsapp): boolean {
  return approved(binding) && path === '/api/whatsapp/session';
}

/** Server egress may reach only this host's registered sales session lifecycle. */
export function permitsWhatsAppPairing(url: URL, method: string, binding: PairingBinding = whatsapp): boolean {
  if (!approved(binding) || !binding.proxyOrigin || url.origin !== binding.proxyOrigin
      || url.protocol !== 'https:' || url.username || url.password || url.hash) return false;
  const root = '/waha/api/sessions';
  const own = `${root}/${binding.salesSession}`;
  if (method === 'GET' && url.pathname === `/waha/api/${binding.salesSession}/auth/qr`)
    return ['', '?format=image', '?format=raw'].includes(url.search);
  if (url.pathname === root && method === 'GET') return ['', '?all=true'].includes(url.search);
  if (url.search) return false;
  if (url.pathname === root) return method === 'POST';
  if (url.pathname === own) return method === 'GET' || method === 'PUT';
  if (method === 'POST' && ['start', 'restart', 'stop'].some(action => url.pathname === `${own}/${action}`)) return true;
  return method === 'POST' && url.pathname === `/waha/api/${binding.salesSession}/auth/request-code`;
}
