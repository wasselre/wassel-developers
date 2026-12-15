/**
 * The old Settings → WhatsApp addresses (/settings/whatsapp?tab=…&section=…) open the same place in the WhatsApp
 * workspace (owner, 2026-12-15), so links made before keep working.
 */
import { Navigate, useLocation } from 'react-router-dom';
import { whatsappPathForSettings } from './sections';

export default function FromSettings() {
  const { search, hash } = useLocation();
  return <Navigate to={`${whatsappPathForSettings(search)}${hash}`} replace />;
}
