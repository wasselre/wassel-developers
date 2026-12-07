import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HelpButton } from './HelpButton';
import { Overlay } from './Overlay';

// The real pop-up is checked in Overlay.test.tsx and the rendered check; here only what HelpButton gives it.
vi.mock('./Overlay', () => ({ Overlay: function Overlay() { return null; } }));
vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'ar' }),
}));

let renderer: ReactTestRenderer | null = null;
afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
});

describe('HelpButton (P13.S7.1)', () => {
  it('is an ⓘ button named for what it explains, with the explanation out of the page until opened', () => {
    const html = renderToStaticMarkup(<HelpButton topic="الإقفال الشهري"><p>يُقفل الشهر بعد مطابقة الحسابات.</p></HelpButton>);
    expect(html).toContain('aria-label="شرح الإقفال الشهري"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('يُقفل الشهر');
  });

  it('opens the explanation in the standard pop-up, titled by the topic, and closes it', () => {
    act(() => { renderer = create(<HelpButton topic="الإقفال الشهري"><p>نص الشرح</p></HelpButton>); });
    const overlay = () => renderer!.root.findByType(Overlay);
    expect(overlay().props.open).toBe(false);
    expect(overlay().props.title).toBe('الإقفال الشهري');
    expect(overlay().props.phonePresentation).toBe('sheet');
    const button = renderer!.root.find((node) => node.type === 'button' && node.props['aria-label'] === 'شرح الإقفال الشهري');
    act(() => button.props.onClick());
    expect(overlay().props.open).toBe(true);
    act(() => overlay().props.onClose());
    expect(overlay().props.open).toBe(false);
  });
});
