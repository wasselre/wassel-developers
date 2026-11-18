import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PickerTrigger } from '@/components/ui/standard/PickerPanel';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import FilesPick from './FilesPick';

vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string; authUid: string | null }) => unknown) => selector({ language: 'ar', authUid: 'user-1' }),
}));

let renderer: ReactTestRenderer | null = null;
beforeEach(() => {
  vi.stubGlobal('window', {
    ...globalThis,
    matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
  });
});
afterEach(() => { act(() => renderer?.unmount()); renderer = null; vi.unstubAllGlobals(); });

const OPTIONS = [
  { value: '', label: 'غير محدد' },
  { value: 'contract', label: 'TEST عقد تجريبي' },
  { value: 'brochure', label: 'TEST كتيّب تجريبي' },
];

describe('FilesPick', () => {
  it('maps Files options onto the standard picker and reports the chosen value', async () => {
    const onChange = vi.fn();
    await act(async () => {
      renderer = create(<FilesPick label="نوع المستند" value="contract" options={OPTIONS} onChange={onChange} />);
    });
    const picker = renderer!.root.findByType(SearchPicker);
    expect(picker.props.label).toBe('نوع المستند');
    expect(picker.props.valueLabel).toBe('TEST عقد تجريبي');
    // Files lists (people, records, classifications) are never remembered as recent choices by default.
    expect(picker.props.noRecent).toBe(true);
    await act(async () => { renderer!.root.findByType(PickerTrigger).props.onClick(); });
    const rows = renderer!.root.findAllByProps({ role: 'option' });
    expect(rows.length).toBe(3);
    await act(async () => { rows[2]!.props.onClick(); });
    expect(onChange).toHaveBeenCalledWith('brochure');
  });

  it('keeps a disabled field closed', async () => {
    await act(async () => {
      renderer = create(<FilesPick label="المالك" value="" options={OPTIONS} onChange={() => {}} disabled sensitive />);
    });
    expect(renderer!.root.findByType(SearchPicker).props.disabled).toBe(true);
  });
});

describe('Files screens use the standard controls', () => {
  const root = join(process.cwd(), 'src/pages/Files');
  const sources: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.tsx$/.test(name) && !/\.test\.tsx$/.test(name)) sources.push(path);
    }
  };
  walk(root);

  it('draws no browser dropdown or browser date field (SPEC P2, P4)', () => {
    const offenders = sources.filter((path) => {
      const code = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      return /<select\b|type=["'](?:date|datetime-local|month|week|time)["']/.test(code);
    });
    expect(offenders).toEqual([]);
  });
});
