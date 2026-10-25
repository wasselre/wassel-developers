/**
 * The client's open reservations with their progress card (docs/reservation-signing.md),
 * on the follow-up task page so the agent sees where each reservation stands
 * and acts on it without opening the unit.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { FileSignature } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { isAdmin } from '@/lib/permissions';
import { linkedId } from '@/lib/inventory/commercial';
import { inventoryAction } from '@/lib/inventory/client';
import { modelByName } from '@/lib/projects/projectView';
import ReservationGates from '@/pages/ProjectsInventory/ReservationGates';

const OPEN = ['draft', 'confirmed'];

export default function ClientReservationsPanel({ clientId, isAr }: { clientId: string; isAr: boolean }) {
  const store = useAppStore();
  const holdsConfirm = useHas('sales', 'reservations.confirm');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rm = modelByName(store.models, 'reservations'), um = modelByName(store.models, 'units'), pm = modelByName(store.models, 'all_projects');
  const rows = (rm ? store.records[rm.id] ?? [] : []).filter((r) => linkedId(r.data.client_id) === clientId && OPEN.includes(String(r.data.reservation_status)));
  if (!rows.length) return null;
  const admin = !!store.currentUserId && isAdmin(store.currentUserId, store.users, store.profiles, store.previewProfileId);
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const unitLabel = (unitId: unknown) => {
    const unit = um ? (store.records[um.id] ?? []).find((u) => u.id === linkedId(unitId)) : undefined;
    const project = pm && unit ? (store.records[pm.id] ?? []).find((p) => p.id === linkedId(unit.data.project_id)) : undefined;
    return [project?.data.project_name, unit ? t(`وحدة ${String(unit.data.unit_number ?? '')}`, `Unit ${String(unit.data.unit_number ?? '')}`) : null].filter(Boolean).join(' · ');
  };
  const run = async (action: string, id: string, payload: Record<string, unknown> = {}) => {
    const row = rows.find((r) => r.id === id);
    setBusy(true); setError(null);
    try { await inventoryAction(action, linkedId(row?.data.unit_id) ?? undefined, id, payload); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  return (
    <section className="card p-4 space-y-3 text-xs" aria-label={t('حجوزات العميل', 'Client reservations')}>
      <h2 className="flex items-center gap-2 text-sm font-bold text-chocolate"><FileSignature size={16} />{t('حجوزات العميل', 'Client reservations')}</h2>
      {error && <p role="alert" className="text-red-600">{error}</p>}
      {rows.map((r) => (
        <article key={r.id} className="space-y-2">
          <p className="flex flex-wrap items-center justify-between gap-2 font-semibold text-charcoal/80">{unitLabel(r.data.unit_id)}
            <Link to={`/sales-workspace/deals?deal=${r.id}`} className="font-normal text-copper underline">{t('فتح الصفقة', 'Open the deal')}</Link></p>
          <ReservationGates reservation={r} isAr={isAr} canAct={admin} canConfirm={admin || holdsConfirm} busy={busy} run={run} />
        </article>
      ))}
    </section>
  );
}
