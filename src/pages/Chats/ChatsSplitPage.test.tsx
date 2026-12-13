import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ phone: false, width: 0, mounts: 0, observers: [] as (() => void)[] }));
vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (s: object) => unknown) => selector({ language: 'en', models: [], records: {}, waDevices: [], waDevicesLoaded: true, subscribeToAllChats() {}, unsubscribeFromAllChats() {} }) }));
vi.mock('@/components/chat/WhatsAppLineBanner', () => ({ default: () => null }));
vi.mock('./components/ChatList', () => ({ default: () => <p>list</p> }));
vi.mock('./components/ChatDetail', async () => {
  const { useEffect } = await import('react');
  return {
    default: ({ onePane }: { onePane: boolean }) => {
      useEffect(() => { f.mounts += 1; }, []);
      return <p data-one-pane={onePane}>chat</p>;
    },
    ChatDetailEmptyPane: () => <p>choose a chat</p>,
  };
});

import ChatsSplitPage from './ChatsSplitPage';

let view: ReactTestRenderer | null = null;
const CHAT = '/model/chats/chat-1';
const mount = (path: string) => act(() => {
  view = create(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/model/chats" element={<ChatsSplitPage embedded />} />
        <Route path="/model/chats/:recordId" element={<ChatsSplitPage embedded />} />
      </Routes>
    </MemoryRouter>,
    { createNodeMock: () => ({ getBoundingClientRect: () => ({ width: f.width }) }) },
  );
});
const resize = (width: number) => act(() => { f.width = width; f.observers.forEach((measure) => measure()); });
const pane = (name: string) => view!.root.find((n) => n.type === 'div' && String(n.props.className).startsWith(`chats-split__${name}`)).props.className.split(' ') as string[];
const shown = () => [!pane('list').includes('hidden') && 'list', !pane('detail').includes('hidden') && 'chat'].filter(Boolean).join('+');
const onePane = () => view!.root.find((n) => n.type === 'p' && n.props['data-one-pane'] !== undefined).props['data-one-pane'];

beforeEach(() => {
  Object.assign(f, { phone: false, width: 0, mounts: 0, observers: [] });
  vi.stubGlobal('window', { matchMedia: () => ({ matches: f.phone, addEventListener() {}, removeEventListener() {} }) });
  vi.stubGlobal('ResizeObserver', class { constructor(measure: () => void) { f.observers.push(measure); } observe() {} disconnect() {} });
});
afterEach(() => { if (view) act(() => view!.unmount()); view = null; vi.unstubAllGlobals(); });

describe('the list and the conversation share the page only where it has room for both', () => {
  it.each([
    ['a tablet with the side menu open', 476], ['a tablet with the side menu closed', 684], ['one pixel short', 919],
  ])('shows one of them on %s (%i px of page)', (_name, width) => {
    f.width = width;
    mount(CHAT);
    expect(shown()).toBe('chat');
    expect(onePane()).toBe(true);
    act(() => view!.unmount());
    mount('/model/chats');
    expect(shown()).toBe('list');
    expect(pane('list')).toContain('w-full');
  });

  it.each([['the limit', 920], ['a 1280 px laptop with the side menu open', 936]])('shows both at %s (%i px of page)', (_name, width) => {
    f.width = width;
    mount(CHAT);
    expect(shown()).toBe('list+chat');
    expect(onePane()).toBe(false);
    expect(pane('list')).toContain('w-[360px]');
  });

  it('keeps the open conversation mounted while the room changes', () => {
    f.width = 1044;
    mount(CHAT);
    expect(shown()).toBe('list+chat');
    resize(836);
    expect(shown()).toBe('chat');
    resize(1044);
    expect(shown()).toBe('list+chat');
    expect(f.mounts).toBe(1);
  });

  it('shows one on a phone, whatever the page measures', () => {
    Object.assign(f, { phone: true, width: 1000 });
    mount(CHAT);
    expect(shown()).toBe('chat');
    expect(onePane()).toBe(true);
  });
});
