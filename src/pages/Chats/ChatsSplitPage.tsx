import { useCallback, useEffect } from 'react';
import { useLocation, useParams, useSearchParams } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowPage, useNarrowScreen } from '@/components/ui/standard/responsive';
import ChatList from './components/ChatList';
import ChatAtLine from './components/ChatAtLine';
import { ChatDetailEmptyPane } from './components/ChatDetail';
import WhatsAppLineBanner from '@/components/chat/WhatsAppLineBanner';
import '@/components/ui/standard/tokens.css';
import './components/chats.css';

/**
 * The narrowest page that holds the list and an open conversation side by side: the list's 360 px and about 560 px,
 * the least in which the conversation's name, number, buttons, task bar and message box are all whole in both
 * languages. Below it the page shows one of them, as a phone does. A 1280 px laptop with the side menu open has 936.
 */
const BOTH_PANES_WIDTH = 920;
/** UI-CH-1: from here the list is 400 px, so its header's search has room to read; the conversation keeps its 560. */
const WIDE_LIST_WIDTH = 960;
/** Owner, Chats round 4: from here the client status panel (300 px) sits beside an open conversation; the list is then
 *  360 px (400 while no conversation is open). */
const PANEL_WIDTH = 1240;

/**
 * Two-pane chats layout. Replaces both the standalone ChatListPage and
 * ChatDetailPage — routes `/model/chats` and `/model/chats/:recordId`
 * both land here. Both panes show where the page itself has room for them;
 * on a phone, and on a page narrower than BOTH_PANES_WIDTH (a tablet), only
 * the one the URL indicates shows (list when no recordId, detail otherwise).
 * The panes keep their place in the tree, so what was typed survives a turn.
 *
 * Mount lifecycle: subscribes to Supabase Realtime on the whole
 * `chat_messages` table (no filter) for as long as the user is on this
 * route. That's what makes the left-pane list update live when a
 * message arrives for a conversation the user isn't currently viewing
 * — no refresh required.
 *
 * `embedded`: rendered as the Sales workspace's WhatsApp section (under its
 * header and tabs) instead of as a page of its own. On a phone an open
 * conversation still covers the whole screen, like WhatsApp itself.
 *
 * Drawn with the design standard (SPEC §8: WhatsApp keeps its own messaging layout; the basics, pieces and states
 * apply): white panes with earth hairlines on the cream ground.
 */
export default function ChatsSplitPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { recordId } = useParams();
  // `?line=<number>`: which of the contact's per-number chats is open (a
  // contact who talked to two of our numbers is two chats).
  const [searchParams, setSearchParams] = useSearchParams();
  const { state } = useLocation() as { state: unknown };
  const line = searchParams.get('line');
  // The line found for an address that named none takes that address's place; going to another line is a step of its own.
  const toLine = useCallback((next: string, settled: boolean) => {
    setSearchParams((now) => { const to = new URLSearchParams(now); to.set('line', next); return to; }, { replace: settled, state: settled ? state : undefined });
  }, [setSearchParams, state]);
  const language = useStandardLanguage();
  const phone = useNarrowScreen();
  // Counts the limits the page is under: 0 from 960 px, 1 from 920, 2 below.
  const [pageRef, squeezed] = useNarrowPage(PANEL_WIDTH, WIDE_LIST_WIDTH, BOTH_PANES_WIDTH);
  const onePane = phone || squeezed > 2;
  const withPanel = !phone && squeezed === 0;
  const wideList = squeezed === 1;
  const subscribeToAllChats = useAppStore((s) => s.subscribeToAllChats);
  const unsubscribeFromAllChats = useAppStore((s) => s.unsubscribeFromAllChats);

  useEffect(() => {
    subscribeToAllChats();
    return () => unsubscribeFromAllChats();
  }, [subscribeToAllChats, unsubscribeFromAllChats]);

  // Mobile: edge-to-edge, full-screen native inbox. The negative margins cancel
  // the AppLayout <main> mobile padding (px-4 py-6); the root is overflow-x-hidden
  // so the -mx can't spawn a horizontal scrollbar. Height tracks the VISUAL
  // viewport (`--app-height`, kept in sync by src/lib/viewportHeight.ts) so
  // when the on-screen keyboard opens the container shrinks and the composer
  // stays ABOVE the keyboard instead of behind it (100dvh does NOT shrink for
  // the keyboard on iOS). Defaults to 100dvh. 4.25rem ≈ the sticky Header
  // (68px). Desktop (md+) unchanged: the framed, inset two-pane card.
  // With a conversation open the app bar is hidden on phones (AppLayout), so
  // the split takes the full visual viewport. Sales' salesNav.css keys its
  // heights on `.chats-split` and `.fixed`, so those class names stay.
  const layout = embedded
    // design-allow no-hand-made-popups: an open conversation covers the phone screen inside the Sales workspace, as WhatsApp does (own layout, SPEC §8); not a pop-up
    ? `${recordId ? 'fixed inset-0 z-40 h-(--app-height)' : 'h-[calc(var(--app-height)-8rem)] chats-split--framed'} md:static md:z-auto md:h-[calc(100vh-8rem)] md:shrink-0 md:min-h-0 chats-split--framed-md`
    : `-mx-4 -mt-6 ${recordId ? 'h-(--app-height)' : 'h-[calc(var(--app-height)-4.25rem)]'} md:mx-0 md:mt-0 md:h-[calc(100vh-8rem)] chats-split--framed-md`;

  return (
    <div ref={pageRef} className={`chats-split ${layout} flex flex-col overflow-hidden`} dir={standardDirection(language)} lang={language}>
      {/* Inside the split, so the two panes shrink for it on every layout. */}
      <WhatsAppLineBanner className="border-x-0 border-t-0" />
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left: list. Hidden when there is room for one pane and a chat is selected. */}
        <div className={`chats-split__list shrink-0 flex-col ${onePane ? 'w-full' : withPanel && recordId ? 'w-[360px]' : withPanel || wideList ? 'w-[400px]' : 'w-[360px]'} ${onePane && recordId ? 'hidden' : 'flex'}`}>
          <ChatList selectedRecordId={recordId ?? null} />
        </div>

        {/* Right: detail or placeholder. Hidden when there is room for one pane and no chat is selected. */}
        <div className={`chats-split__detail flex-1 min-w-0 flex-col ${onePane && !recordId ? 'hidden' : 'flex'}`}>
          {recordId ? (
            <ChatAtLine recordId={recordId} line={line} onePane={onePane} sidePanel={withPanel} onLine={toLine} />
          ) : (
            <ChatDetailEmptyPane isAr={language === 'ar'} />
          )}
        </div>
      </div>
    </div>
  );
}
