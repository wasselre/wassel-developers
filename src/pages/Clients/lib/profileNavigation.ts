export type ProfileTabKey = 'profile' | 'activity' | 'linked';
export type ActivitySection = 'timeline' | 'whatsapp' | 'calls' | 'ai';

/** Preserve saved links from the old profile's eleven tabs. */
export function profileDestination(tab: string | null): { tab: ProfileTabKey; section?: string } {
  if (['timeline', 'whatsapp', 'calls', 'ai'].includes(tab ?? '')) return { tab: 'activity', section: tab! };
  if (tab === 'activity') return { tab: 'activity', section: 'timeline' };
  if (['related', 'linked', 'portals'].includes(tab ?? '')) return { tab: 'linked', section: tab === 'portals' ? 'portals' : undefined };
  if (['preferences', 'options', 'notes'].includes(tab ?? '')) return { tab: 'profile', section: tab! };
  return { tab: 'profile' };
}
