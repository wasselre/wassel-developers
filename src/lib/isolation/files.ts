// Deleting files and folders from the library. Who may is decided per file and
// folder by wassell_can_access_file and wassell_can_access_folder, as the /files
// routes are; the database's guards still refuse issued documents.
export const fileActionsCapability = {
  enabled: true,
  apiPaths: ['/api/files/delete', '/api/files/delete-folder'],
} as const;

type Capability = { enabled: boolean; apiPaths: readonly string[] };

export function fileActionsPathEnabled(path: string, config: Capability = fileActionsCapability): boolean {
  return config.enabled && config.apiPaths.includes(path);
}
