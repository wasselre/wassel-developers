import { act, create } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import { StandardLanguageProvider, useStandardLanguage } from './language';
const preference = vi.hoisted(() => ({ language: 'ar' }));
vi.mock('@/stores/appStore', () => ({ useAppStore: (select: (state: typeof preference) => unknown) => select(preference) }));
function Probe() { return <span>{useStandardLanguage()}</span>; }
describe('Scoped standard UI language', () => {
  it('lets a public link use English without changing the signed-in preference and restores the fallback', () => {
    let view!: ReturnType<typeof create>;
    act(() => { view = create(<StandardLanguageProvider language="en"><Probe /></StandardLanguageProvider>); });
    expect(view.root.findByType('span').children).toEqual(['en']); expect(preference.language).toBe('ar');
    act(() => { view.update(<Probe />); }); expect(view.root.findByType('span').children).toEqual(['ar']);
    act(() => { view.unmount(); });
  });
  it('uses the nearest boundary and preserves the normal English fallback', () => {
    preference.language = 'en'; let view!: ReturnType<typeof create>;
    act(() => { view = create(<StandardLanguageProvider language="en"><StandardLanguageProvider language="ar"><Probe /></StandardLanguageProvider></StandardLanguageProvider>); });
    expect(view.root.findByType('span').children).toEqual(['ar']); expect(preference.language).toBe('en');
    act(() => { view.update(<Probe />); }); expect(view.root.findByType('span').children).toEqual(['en']);
    act(() => { view.unmount(); }); preference.language = 'ar';
  });
});
