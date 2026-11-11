const activeTenant = tenant => tenant && tenant.removed_at == null && tenant.removedAt == null;
const lineCount = tenant => {
  if (Array.isArray(tenant.lines)) return tenant.lines.length;
  const value = tenant.line_count ?? tenant.lineCount ?? tenant.lines ?? 0;
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
};

export function gatewayLines(gateway, tenants) {
  return tenants.filter(tenant => activeTenant(tenant) && (tenant.gateway_id ?? tenant.gateway) === gateway.id)
    .reduce((total, tenant) => total + lineCount(tenant), 0);
}

export function pickGateway({ gateways = [], tenants = [], company, preferRegion = 'me-central1', sharedPoolEnabled = false } = {}) {
  if (typeof company !== 'string' || !company) throw new Error('A company is required');
  if (!['me-central1', 'me-central2'].includes(preferRegion)) throw new Error('Unsupported preferred region');
  const active = tenants.filter(activeTenant);
  const dedicated = active.find(tenant => tenant.company === company && tenant.dedicated === true);
  if (dedicated) {
    const gateway = gateways.find(item => item.id === (dedicated.gateway_id ?? dedicated.gateway) && item.status !== 'retired');
    if (gateway) return gateway.id;
  }
  if (sharedPoolEnabled !== true) return 'needs_new_dedicated';

  const candidates = gateways.filter(gateway => {
    if (gateway.status !== 'active' || gateway.region !== preferRegion || !Number.isSafeInteger(gateway.capacity) || gateway.capacity < 1) return false;
    const occupants = active.filter(tenant => (tenant.gateway_id ?? tenant.gateway) === gateway.id);
    if (occupants.some(tenant => tenant.legacy === true || tenant.dedicated === true)) return false;
    const lines = gatewayLines(gateway, active);
    return lines < gateway.capacity && lines / gateway.capacity < 0.8;
  });
  candidates.sort((left, right) => {
    const fill = gatewayLines(left, active) / left.capacity - gatewayLines(right, active) / right.capacity;
    return fill || left.id.localeCompare(right.id);
  });
  return candidates[0]?.id ?? 'needs_new_shared';
}
