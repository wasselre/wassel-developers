import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EmptyState, FailedState, LoadingShapes, NoAccessState, ScreenState, type ScreenStateProps } from './States';
import { useDelayedFlag } from './useDelayedFlag';

const language = vi.hoisted(() => ({ value: 'ar' }));
vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: language.value }),
}));

let renderer: ReactTestRenderer | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  language.value = 'ar';
});

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const props = (status: ScreenStateProps['status']): ScreenStateProps => ({
  status,
  loading: { variant: 'list', label: 'جارٍ تحميل العملاء' },
  empty: { message: 'سيظهر عملاؤك هنا عندما تضيف أول عميل.', action: { label: 'إضافة عميل', onClick: () => undefined } },
  failed: { message: 'تعذّر تحميل العملاء: لا يوجد اتصال.', onRetry: () => undefined },
  noAccess: { grantedBy: 'ماجد (المدير)', onRequest: () => undefined },
  children: <p>قائمة العملاء</p>,
});

function Flag({ active }: { active: boolean }) {
  return <span>{String(useDelayedFlag(active, 300))}</span>;
}

describe('useDelayedFlag', () => {
  it('turns on only after the delay and off at once', () => {
    act(() => { renderer = create(<Flag active />); });
    expect(renderer!.root.findByType('span').props.children).toBe('false');
    act(() => { vi.advanceTimersByTime(299); });
    expect(renderer!.root.findByType('span').props.children).toBe('false');
    act(() => { vi.advanceTimersByTime(1); });
    expect(renderer!.root.findByType('span').props.children).toBe('true');
    act(() => { renderer!.update(<Flag active={false} />); });
    expect(renderer!.root.findByType('span').props.children).toBe('false');
  });
});

describe('the five states', () => {
  it('draws the empty state with its icon, one line and the first action as the main button', () => {
    const html = renderToStaticMarkup(<EmptyState message="سيظهر عملاؤك هنا." action={{ label: 'إضافة عميل', onClick: () => undefined }} />);
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('سيظهر عملاؤك هنا.');
    expect(html).toContain('data-tone="main"');
    expect(html).toContain('إضافة عميل');
  });

  it('keeps the loading region busy and shows the shapes only after 300 ms, without a spinner', () => {
    act(() => { renderer = create(<LoadingShapes variant="record" label="جارٍ تحميل سارة" />); });
    const region = () => renderer!.root.findByProps({ role: 'status' });
    expect(region().props['aria-busy']).toBe('true');
    expect(renderer!.root.findAll((node) => node.props.className === 'standard-loading__record')).toHaveLength(0);
    act(() => { vi.advanceTimersByTime(300); });
    expect(renderer!.root.findAll((node) => node.props.className === 'standard-loading__record')).toHaveLength(1);
    expect(JSON.stringify(renderer!.toJSON())).toContain('جارٍ تحميل سارة');
    expect(JSON.stringify(renderer!.toJSON())).not.toContain('spinner');
  });

  it('draws each layout variant', () => {
    for (const variant of ['list', 'cards', 'record', 'form'] as const) {
      act(() => { renderer = create(<LoadingShapes variant={variant} delay={0} />); });
      act(() => { vi.runOnlyPendingTimers(); });
      expect(renderer!.root.findAll((node) => node.props.className === `standard-loading__${variant}`)).toHaveLength(1);
      act(() => renderer!.unmount());
      renderer = null;
    }
  });

  it('draws only the record body below an identity already on screen', () => {
    act(() => { renderer = create(<LoadingShapes variant="record-body" delay={0} />); });
    act(() => { vi.runOnlyPendingTimers(); });
    const has = (name: string) => renderer!.root.findAll((node) => node.props.className === name).length;
    expect(has('standard-loading__record-body')).toBe(1);
    expect(has('standard-loading__avatar')).toBe(0);
    expect(has('standard-loading__stage')).toBe(0);
    expect(has('standard-loading__identity')).toBe(0);
  });

  it('says who gives access, offers the request, and confirms it in the past tense', async () => {
    const onRequest = vi.fn(async () => undefined);
    await act(async () => { renderer = create(<NoAccessState grantedBy="ماجد (المدير)" onRequest={onRequest} />); });
    const text = () => JSON.stringify(renderer!.toJSON());
    expect(text()).toContain('يمنحك الوصول:');
    expect(text()).toContain('ماجد (المدير)');
    expect(text()).not.toMatch(/40[13]|error/i);
    await act(async () => { renderer!.root.findByType('button').props.onClick({ preventDefault() {} }); await Promise.resolve(); });
    expect(onRequest).toHaveBeenCalledTimes(1);
    expect(text()).toContain('أرسلنا طلبك إلى ماجد (المدير).');
    expect(renderer!.root.findAllByType('button')).toHaveLength(0);
  });

  it('tells the person when the access request did not go', async () => {
    await act(async () => { renderer = create(<NoAccessState grantedBy="ماجد" onRequest={() => Promise.reject(new Error('500'))} />); });
    await act(async () => { renderer!.root.findByType('button').props.onClick({ preventDefault() {} }); await Promise.resolve(); await Promise.resolve(); });
    const alert = renderer!.root.findByProps({ role: 'alert' });
    expect(alert.props.children).toContain('لم يُرسل الطلب');
    expect(alert.props.children).not.toContain('500');
  });

  it('says in general terms who gives access and offers no button when nothing can take the request', () => {
    const html = renderToStaticMarkup(<NoAccessState />);
    expect(html).toContain('يمنحك الوصول مدير مساحة العمل من إعدادات الأدوار');
    expect(html).not.toContain('<button');
    const named = renderToStaticMarkup(<NoAccessState grantedBy="ماجد (المدير)" />);
    expect(named).toContain('يمنحك الوصول: ماجد (المدير)');
    expect(named).not.toContain('<button');
  });

  it('shows an open request as already sent', () => {
    const html = renderToStaticMarkup(<NoAccessState grantedBy="ماجد" onRequest={() => undefined} requested />);
    expect(html).toContain('أرسلنا طلبك إلى ماجد.');
    expect(html).not.toContain('<button');
    expect(renderToStaticMarkup(<NoAccessState onRequest={() => undefined} requested />)).toContain('أرسلنا طلبك.');
  });

  it('follows the English app language', () => {
    language.value = 'en';
    expect(renderToStaticMarkup(<NoAccessState />)).toContain('The workspace manager gives access in the roles settings');
    const html = renderToStaticMarkup(<NoAccessState grantedBy="Majed (manager)" onRequest={() => undefined} />);
    expect(html).toContain('dir="ltr"');
    expect(html).toContain('Request access');
  });
});

describe('FailedState', () => {
  it('can be retried again after a retry that resolved while the screen stayed failed', async () => {
    const onRetry = vi.fn(async () => undefined);
    await act(async () => { renderer = create(<FailedState message="تعذّر التحميل." onRetry={onRetry} />); });
    const retry = () => renderer!.root.findByType('button');
    await act(async () => { retry().props.onClick({ preventDefault() {} }); await Promise.resolve(); });
    expect(retry().props['aria-busy']).toBeUndefined();
    await act(async () => { retry().props.onClick({ preventDefault() {} }); await Promise.resolve(); });
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it('shows a rejected retry as failed', async () => {
    await act(async () => { renderer = create(<FailedState message="تعذّر التحميل." onRetry={() => Promise.reject(new Error('x'))} />); });
    await act(async () => { renderer!.root.findByType('button').props.onClick({ preventDefault() {} }); await Promise.resolve(); await Promise.resolve(); });
    expect(JSON.stringify(renderer!.toJSON())).toContain('لم تنجح إعادة المحاولة');
  });

  it('announces the same message again for a new attempt', async () => {
    await act(async () => { renderer = create(<FailedState message="تعذّر التحميل." attempt={1} onRetry={() => undefined} />); });
    const message = () => renderer!.root.findByProps({ className: 'standard-failure-banner__content' }).children[0];
    const first = message();
    await act(async () => { renderer!.update(<FailedState message="تعذّر التحميل." attempt={2} onRetry={() => undefined} />); });
    expect(message()).not.toBe(first);
  });
});

describe('ScreenState', () => {
  it('draws the right state for each status', () => {
    expect(renderToStaticMarkup(<ScreenState {...props('loading')} />)).toContain('aria-busy="true"');
    expect(renderToStaticMarkup(<ScreenState {...props('empty')} />)).toContain('إضافة عميل');
    const failed = renderToStaticMarkup(<ScreenState {...props('failed')} />);
    expect(failed).toContain('role="alert"');
    expect(failed).toContain('إعادة المحاولة');
    expect(failed).not.toContain('aria-label="إغلاق"');
    expect(renderToStaticMarkup(<ScreenState {...props('no-access')} />)).toContain('اطلب الوصول');
    const ready = renderToStaticMarkup(<ScreenState {...props('ready')} />);
    expect(ready).toContain('قائمة العملاء');
    expect(ready).not.toContain('role="alert"');
  });

  it('keeps the content mounted behind a later failure so what was typed stays', () => {
    act(() => { renderer = create(<ScreenState {...props('ready')} />); });
    const content = renderer!.root.findByProps({ className: 'standard-screen-state__content' });
    act(() => { renderer!.update(<ScreenState {...props('failed')} />); });
    expect(content.props.hidden).toBe(true);
    expect(renderer!.root.findByProps({ className: 'standard-screen-state__content' })).toBe(content);
    act(() => { renderer!.update(<ScreenState {...props('ready')} />); });
    expect(content.props.hidden).toBe(false);
  });

  it('needs no no-access or empty props: the general line, and content for a screen that is never empty', () => {
    const { noAccess: _noAccess, empty: _empty, ...rest } = props('no-access');
    const html = renderToStaticMarkup(<ScreenState {...rest} />);
    expect(html).toContain('يمنحك الوصول مدير مساحة العمل من إعدادات الأدوار');
    expect(html).not.toContain('<button');
    expect(renderToStaticMarkup(<ScreenState {...rest} status="empty" />)).toContain('قائمة العملاء');
  });

  it('does not draw content that has never loaded', () => {
    expect(renderToStaticMarkup(<ScreenState {...props('failed')} />)).not.toContain('قائمة العملاء');
  });
});
