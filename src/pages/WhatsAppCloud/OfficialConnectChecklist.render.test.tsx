import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import OfficialConnectChecklist, { CHECKLIST, checklistBlock } from './OfficialConnectChecklist';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';

let renderer: ReactTestRenderer | null = null;
const text = (node: ReactTestInstance): string => node.children.map((child) => typeof child === 'string' ? child : text(child)).join('');
afterEach(async () => { if (renderer) await act(async () => { renderer?.unmount(); }); renderer = null; });

describe('the add-a-line checklist', () => {
  it("waits only for what Meta's window needs: the card can follow after connecting", () => {
    expect(checklistBlock({}, false)).toBe('Complete the "Before connecting" list first. Still open: the Facebook account, the number, the name.');
    expect(checklistBlock({ account: 'ready', number: 'ready', name: 'not_yet' }, true)).toBe('أكمل قائمة «قبل الربط» أولاً. بقي: الاسم.');
    expect(checklistBlock({ account: 'ready', number: 'ready', name: 'ready' }, false)).toBeNull();
    expect(CHECKLIST.filter((item) => !item.beforeConnect).map((item) => item.key)).toEqual(['card']);
  });

  it('says what to do for an item that is not ready, and lifts the wait once all three are ready', async () => {
    const onBlockChange = vi.fn();
    await act(async () => { renderer = create(<OfficialConnectChecklist ar={false} onBlockChange={onBlockChange} />); });
    const choose = async (index: number, value: string) => { await act(async () => { renderer!.root.findAllByType(ChoiceButtons)[index]!.props.onChange(value); }); };
    expect(onBlockChange).toHaveBeenLastCalledWith(expect.stringContaining('Still open: the Facebook account, the number, the name.'));
    await choose(1, 'not_yet');
    expect(renderer!.root.findAll((node) => node.props.role === 'note').map(text).join(' ')).toContain('delete the account from the app first');
    await choose(0, 'ready'); await choose(1, 'ready'); await choose(2, 'ready');
    expect(onBlockChange).toHaveBeenLastCalledWith(null);
  });
});
