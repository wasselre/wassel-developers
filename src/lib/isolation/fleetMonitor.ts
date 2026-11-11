// Fleet monitor (fleet-ops M1; docs/fleet/monitor.md): read-only counts and states only.
// The address answers nothing without the company's own monitor token, and makes no outbound request.

export const fleetMonitorCapability = { enabled: true } as const;

type Capability = Pick<typeof fleetMonitorCapability, 'enabled'>;

/** The machine-only route exists only while the reviewed capability is on. */
export function fleetMonitorPathEnabled(path: string, config: Capability = fleetMonitorCapability): boolean {
  return config.enabled && path === '/api/fleet/monitor';
}
