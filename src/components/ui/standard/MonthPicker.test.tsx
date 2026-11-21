import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MonthPicker } from './MonthPicker';
import { PickerTrigger } from './PickerPanel';
import { TextField } from './Field';
vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (state: unknown) => unknown) => selector({ language: 'en', authUid: null }) }));
vi.mock('./PickerPanel', async (original) => ({ ...await original<typeof import('./PickerPanel')>(), PickerPanel: ({ open, children }: { open: boolean; children: React.ReactNode }) => open ? <div>{children}</div> : null }));
let renderer: ReactTestRenderer | undefined;
beforeEach(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); });
afterEach(async () => { if (renderer) await act(async () => renderer?.unmount()); renderer = undefined; vi.unstubAllGlobals(); });
const months = () => renderer!.root.findByProps({ 'aria-label': 'Months of the year' }).findAllByType('button');
async function open(props: React.ComponentProps<typeof MonthPicker>) { await act(async () => { renderer = create(<MonthPicker {...props} />); }); await act(async () => renderer!.root.findByType(PickerTrigger).props.onClick({ preventDefault: vi.fn() })); }
describe('month period selection', () => {
  it('keeps the month contract and refuses future payroll periods', async () => { const change = vi.fn(); await open({ label: 'Month', value: '2026-10', max: '2026-11', onChange: change }); expect(months()).toHaveLength(12); expect(months()[11]!.props.disabled).toBe(true); expect(months()[10]!.props.disabled).toBe(false); await act(async () => months()[10]!.props.onClick({ preventDefault: vi.fn() })); expect(change).toHaveBeenCalledExactlyOnceWith('2026-11'); expect(renderer!.root.findByType(PickerTrigger).props.value).toBe('October 2026'); });
  it('normalizes Arabic year digits and applies the lower bound without creating a date', async () => { const change = vi.fn(); await open({ label: 'Month', value: '2026-01', min: '2026-01', onChange: change }); await act(async () => renderer!.root.findByType(TextField).props.onChange('٢٠٢٥')); expect(renderer!.root.findByType(TextField).props.value).toBe('2025'); expect(months().every((button) => button.props.disabled)).toBe(true); await act(async () => months()[11]!.props.onClick({ preventDefault: vi.fn() })); expect(change).not.toHaveBeenCalled(); });
  it('refuses malformed or zero years and never emits a partial period', async () => { const change = vi.fn(); await open({ label: 'Month', value: '2026-01', onChange: change }); for (const value of ['20', '0000', 'bad']) { await act(async () => renderer!.root.findByType(TextField).props.onChange(value)); expect(months().every((button) => button.props.disabled)).toBe(true); await act(async () => months()[0]!.props.onClick({ preventDefault: vi.fn() })); } expect(change).not.toHaveBeenCalled(); });
});
