import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PickerTrigger } from '@/components/ui/standard/PickerPanel';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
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

const LONG = Array.from({ length: 8 }, (_, index) => ({ value: `type-${index}`, label: `TEST تصنيف ${index}` }));

describe('FilesPick', () => {
  it('shows seven or fewer choices as visible buttons (SPEC P4.1) and reports the chosen value', async () => {
    const onChange = vi.fn();
    await act(async () => {
      renderer = create(<FilesPick label="نوع المستند" value="contract" options={OPTIONS} onChange={onChange} />);
    });
    expect(renderer!.root.findAllByType(SearchPicker)).toHaveLength(0);
    const group = renderer!.root.findByType(ChoiceButtons);
    expect(group.props.label).toBe('نوع المستند');
    const radios = renderer!.root.findAll((node) => node.type === 'button' && node.props.role === 'radio');
    expect(radios).toHaveLength(3);
    await act(async () => { radios[2]!.props.onClick(); });
    expect(onChange).toHaveBeenCalledWith('brochure');
  });

  it('opens a search for longer lists and never remembers people as recent choices', async () => {
    const onChange = vi.fn();
    await act(async () => {
      renderer = create(<FilesPick label="المالك" value="type-3" options={LONG} onChange={onChange} sensitive />);
    });
    const picker = renderer!.root.findByType(SearchPicker);
    expect(picker.props.valueLabel).toBe('TEST تصنيف 3');
    expect(picker.props.noRecent).toBe(true);
    await act(async () => { renderer!.root.findByType(PickerTrigger).props.onClick(); });
    const rows = renderer!.root.findAllByProps({ role: 'option' });
    expect(rows.length).toBe(8);
    await act(async () => { rows[5]!.props.onClick(); });
    expect(onChange).toHaveBeenCalledWith('type-5');
  });

  it('keeps a disabled field on its current value', async () => {
    const onChange = vi.fn();
    await act(async () => {
      renderer = create(<FilesPick label="المالك" value="contract" options={OPTIONS} onChange={onChange} disabled />);
    });
    const options = renderer!.root.findByType(ChoiceButtons).props.options as Array<{ value: string; disabled?: boolean }>;
    expect(options.filter((o) => !o.disabled).map((o) => o.value)).toEqual(['contract']);
    await act(async () => {
      renderer = create(<FilesPick label="المالك" value="type-1" options={LONG} onChange={onChange} disabled />);
    });
    expect(renderer!.root.findByType(SearchPicker).props.disabled).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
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

  it('opens no hand-made pop-up: dialogs and confirmations use the standard Overlay', () => {
    const offenders = sources.filter((path) => /from '@\/components\/ui\/(Modal|ConfirmModal)'/.test(readFileSync(path, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('portals only a contextual menu that names itself as one (SPEC P3: a menu is not a dialog)', () => {
    const portals = sources.filter((path) => /createPortal\(/.test(readFileSync(path, 'utf8')));
    for (const path of portals) {
      const code = readFileSync(path, 'utf8');
      expect(code, path).toMatch(/role="menu"/);
      expect(code, path).toMatch(/aria-expanded/);
      expect(code, path).toMatch(/ArrowDown/);
    }
  });
});
