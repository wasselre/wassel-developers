// Fleet RPC access with injected sources; the database remains the only permission decision-maker.

export type FleetCompany = {
  slug: string;
  name_en: string | null;
  name_ar: string | null;
  status: 'active' | 'suspended' | 'offboarding';
  ring: 'test' | 'early' | 'rest';
  edition: string;
  latest_health_ok: boolean | null;
  latest_health_at: string | null;
  open_alert_count: number;
  worst_alert_level: AlertLevel | null;
  last_release_id: string | null;
  last_release_result: string | null;
  last_nightly_backup_ok: boolean | null;
  last_nightly_backup_at: string | null;
  month_cost_usd: number | null;
};

export type AlertLevel = 'urgent' | 'today' | 'weekly';

export type FleetAlert = {
  id: number;
  slug: string | null;
  level: AlertLevel;
  state: 'open' | 'closed';
  opened_at: string;
};

export type FleetData = {
  companies: FleetCompany[];
  alerts: FleetAlert[];
};

export type RpcError = { code?: string; message?: string };
export type RpcResult = { data: unknown; error: RpcError | null };

export type FleetSource = {
  rpc: (name: string) => PromiseLike<RpcResult>;
};

export class FleetAccessError extends Error {
  constructor() {
    super('Fleet access was denied');
    this.name = 'FleetAccessError';
  }
}

export async function loadFleet(source: FleetSource): Promise<FleetData> {
  const [overview, openAlerts] = await Promise.all([
    source.rpc('fleet_overview'),
    source.rpc('fleet_open_alerts'),
  ]);
  if (isAccessError(overview.error) || isAccessError(openAlerts.error)) throw new FleetAccessError();
  if (overview.error) throw new Error(overview.error.message || 'Fleet overview failed');
  if (openAlerts.error) throw new Error(openAlerts.error.message || 'Fleet alerts failed');
  if (!Array.isArray(overview.data) || !Array.isArray(openAlerts.data)) throw new Error('Fleet response was not a list');
  return {
    companies: overview.data as FleetCompany[],
    alerts: openAlerts.data as FleetAlert[],
  };
}

function isAccessError(error: RpcError | null): boolean {
  return error?.code === '42501';
}
