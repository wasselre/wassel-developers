/** The address of one workspace's settings page, optionally at a group: `/settings/team?tab=workspaces&workspace=<kind>&group=<group>`. */
export function workspaceSettingsHref(kind: string, group?: 'people' | 'roles' | 'work' | 'selling' | 'general'): string {
  const q = new URLSearchParams({ tab: 'workspaces', workspace: kind });
  if (group) q.set('group', group);
  return `/settings/team?${q}`;
}
