import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EmptyLine } from './EmptyLine';

vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'ar' }),
}));

let renderer: ReactTestRenderer | null = null;
afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
});

describe('EmptyLine (P13.S4.5)', () => {
  it('is one line: the message, then its first action as a quiet button; no icon, box or table', () => {
    const onClick = vi.fn();
    act(() => { renderer = create(<EmptyLine message="لا توجد صيانة مفتوحة" action={{ label: 'طلب صيانة', onClick }} />); });
    const html = renderToStaticMarkup(<EmptyLine message="لا توجد صيانة مفتوحة" action={{ label: 'طلب صيانة', onClick }} />);
    expect(html.indexOf('لا توجد صيانة مفتوحة')).toBeLessThan(html.indexOf('طلب صيانة'));
    expect(html).not.toMatch(/<svg|<table|role="img"/);
    const button = renderer!.root.find((node) => node.type === 'button');
    expect(button.props['data-tone']).toBe('quiet');
    act(() => button.props.onClick({ preventDefault() {} }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('keeps a greyed action with its reason, and can stand without an action', () => {
    const html = renderToStaticMarkup(<EmptyLine message="لا توجد أوراق" action={{ label: 'إرفاق ورقة', onClick: () => undefined, disabledReason: 'يحتاج صلاحية الأوراق' }} />);
    expect(html).toContain('يحتاج صلاحية الأوراق');
    expect(renderToStaticMarkup(<EmptyLine message="لا توجد أوراق" />)).not.toContain('<button');
  });
});
