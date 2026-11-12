import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TimeChoices } from './TimeChoices';

vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'ar' }),
}));

let renderer: ReactTestRenderer | null = null;
const now = new Date('2026-11-16T13:30:00Z');
const props = { date: '2026-11-16', value: '', onSelect: () => undefined, from: '15:30', to: '18:00', now };

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
});

describe('TimeChoices', () => {
  it('loads slots for the chosen day and shows a loading state', async () => {
    let resolve!: (slots: Array<{ time: string }>) => void;
    const slots = vi.fn(() => new Promise<Array<{ time: string }>>((done) => { resolve = done; }));
    await act(async () => { renderer = create(<TimeChoices {...props} slots={slots} />); });
    expect(renderer.root.findByProps({ className: 'standard-time-choices__status' }).children).toContain('جارٍ تحميل الأوقات…');

    await act(async () => { resolve([{ time: '17:00' }]); await Promise.resolve(); });
    expect(slots).toHaveBeenCalledWith('2026-11-16');
    expect(renderer.root.findAllByProps({ className: 'standard-time-choices__time' })).toHaveLength(1);
  });

  it('loads once per date when the screen re-renders with a new inline slots function', async () => {
    const calls: string[] = [];
    const freeTimes = async (date: string) => { calls.push(date); return [{ time: '17:00' }]; };
    const render = (date: string, key: number) => <TimeChoices {...props} date={date} data-render={key} slots={(day) => freeTimes(day)} />;
    await act(async () => { renderer = create(render('2026-11-17', 0)); await Promise.resolve(); await Promise.resolve(); });
    for (const key of [1, 2, 3]) {
      await act(async () => { renderer!.update(render('2026-11-17', key)); await Promise.resolve(); await Promise.resolve(); });
    }
    expect(calls).toEqual(['2026-11-17']);
    expect(renderer!.root.findAllByProps({ className: 'standard-time-choices__time' })).toHaveLength(1);
    await act(async () => { renderer!.update(render('2026-11-18', 4)); await Promise.resolve(); await Promise.resolve(); });
    expect(calls).toEqual(['2026-11-17', '2026-11-18']);
  });

  it('shows a failure when loading rejects or returns a non-array', async () => {
    const rejected = vi.fn(async () => { throw new Error('network details'); });
    await act(async () => {
      renderer = create(<TimeChoices {...props} slots={rejected} />);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(renderer.root.findByProps({ className: 'standard-failure-banner' }).props.role).toBe('alert');
    expect(JSON.stringify(renderer.toJSON())).not.toContain('network details');
    act(() => renderer!.unmount());
    renderer = null;

    const malformed = vi.fn(async () => null as unknown as Array<{ time: string }>);
    await act(async () => {
      renderer = create(<TimeChoices {...props} slots={malformed} />);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(renderer.root.findByProps({ className: 'standard-failure-banner' }).props.role).toBe('alert');
  });

  it('explains when there are no free times', async () => {
    await act(async () => {
      renderer = create(<TimeChoices {...props} slots={async () => [{ time: '17:00', taken: true }]} />);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(JSON.stringify(renderer.toJSON())).toContain('لا توجد أوقات متاحة لهذا اليوم. اختر يوماً آخر.');
  });

  it('disables past times today unless allowPast is set', () => {
    const html = renderToStaticMarkup(<TimeChoices {...props} slots={[{ time: '16:00' }, { time: '17:00' }]} />);
    expect(html).toContain('انتهى');
    expect(html).toContain('data-expired="true"');
    expect(html).toContain('disabled=""');
    const allowed = renderToStaticMarkup(<TimeChoices {...props} allowPast slots={[{ time: '16:00' }]} />);
    expect(allowed).not.toContain('data-expired');
    expect(allowed).not.toContain('disabled=""');
  });

  it('uses time-only accessible names when no date is supplied', () => {
    const html = renderToStaticMarkup(<TimeChoices {...props} date="" slots={[{ time: '16:00' }]} allowPast />);
    expect(html).toContain('aria-label="4:00 م"');
    expect(html).toContain('aria-label="الأوقات المتاحة"');
  });
});
