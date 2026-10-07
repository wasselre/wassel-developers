import { describe, expect, it } from 'vitest';
import { profileDestination } from './profileNavigation';

describe('existing client profile links', () => {
  it.each(['calls', 'whatsapp', 'timeline', 'ai'])('keeps %s links on the correct activity channel', (section) => {
    expect(profileDestination(section)).toEqual({ tab: 'activity', section });
  });
  it('keeps portal alerts on linked records with registrations open', () => {
    expect(profileDestination('portals')).toEqual({ tab: 'linked', section: 'portals' });
  });
  it.each(['preferences', 'options', 'notes'])('keeps %s links on their profile section', (section) => {
    expect(profileDestination(section)).toEqual({ tab: 'profile', section });
  });
  it('defaults missing and unknown tabs to the profile', () => {
    expect(profileDestination(null)).toEqual({ tab: 'profile' });
    expect(profileDestination('removed-tab')).toEqual({ tab: 'profile' });
  });
});
