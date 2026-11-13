// Platform data deletion (docs/marketing/providers/meta-data-deletion.md).
// - `/api/platform-data/deletion`: the connect relay forwards a platform's deletion request for one
//   person (signed with a key derived from APP_CONNECT_STATE_SECRET) and asks for its status. It sits
//   in the always-on core module, so a deletion still works when the company's plan drops marketing.
// - `/api/connect/erase`: a company admin with marketing.connections_erase deletes everything stored
//   for one connected account.
// Both also need APP_PLATFORM_DATA_DELETION_ENABLED=true. Off until a reviewed capability change.
export const platformDataDeletionCapability = {
  enabled: false,
  apiPaths: ['/api/platform-data/deletion', '/api/connect/erase'],
};

type Capability = { enabled: boolean; apiPaths: readonly string[] };

export function platformDataDeletionPathEnabled(path: string, config: Capability = platformDataDeletionCapability): boolean {
  return config.enabled === true && config.apiPaths.includes(path);
}

export function platformDataDeletionRuntimeOn(env: Record<string, string | undefined> = typeof process !== 'undefined' ? process.env : {}): boolean {
  return env.APP_PLATFORM_DATA_DELETION_ENABLED === 'true';
}
