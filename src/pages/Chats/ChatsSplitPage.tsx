import { useEffect } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import ChatList from './components/ChatList';
import ChatDetail, { ChatDetailEmptyPane } from './components/ChatDetail';
import WhatsAppLineBanner from '@/components/chat/WhatsAppLineBanner';

/**
 * Two-pane chats layout. Replaces both the standalone ChatListPage and
 * ChatDetailPage — routes `/model/chats` and `/model/chats/:recordId`
 * both land here. The left pane is always visible on desktop; on mobile
 * it collapses to show whichever pane the URL indicates (list when no
 * recordId, detail otherwise).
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
 */
export default function ChatsSplitPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { recordId } = useParams();
  // `?line=<number>`: which of the contact's per-number chats is open (a
  // contact who talked to two of our numbers is two chats).
  const [searchParams] = useSearchParams();
  const line = searchParams.get('line');
  const isAr = useAppStore((s) => s.language === 'ar');
  const subscribeToAllChats = useAppStore((s) => s.subscribeToAllChats);
  const unsubscribeFromAllChats = useAppStore((s) => s.unsubscribeFromAllChats);

  useEffect(() => {
    subscribeToAllChats();
    return () => unsubscribeFromAllChats();
  }, [subscribeToAllChats, unsubscribeFromAllChats]);

  return (
    // Mobile: edge-to-edge, full-screen native inbox. The negative margins cancel
    // the AppLayout <main> mobile padding (px-4 py-6); the root is overflow-x-hidden
    // so the -mx can't spawn a horizontal scrollbar. Height tracks the VISUAL
    // viewport (`--app-height`, kept in sync by src/lib/viewportHeight.ts) so
    // when the on-screen keyboard opens the container shrinks and the composer
    // stays ABOVE the keyboard instead of behind it (100dvh does NOT shrink for
    // the keyboard on iOS). Defaults to 100dvh. 4.25rem ≈ the sticky Header
    // (68px). Desktop (md+) unchanged: the framed, inset two-pane card.
    // With a conversation open the app bar is hidden on phones (AppLayout), so
    // the split takes the full visual viewport.
    <div className={`chats-split ${embedded
      ? `${recordId ? 'fixed inset-0 z-40 h-(--app-height)' : 'h-[calc(var(--app-height)-8rem)] rounded-2xl border border-sand/20'} md:static md:z-auto md:h-[calc(100vh-8rem)] md:shrink-0 md:min-h-0 md:rounded-2xl md:border md:border-sand/20`
      : `-mx-4 -mt-6 ${recordId ? 'h-(--app-height)' : 'h-[calc(var(--app-height)-4.25rem)]'} md:mx-0 md:mt-0 md:h-[calc(100vh-8rem)] md:rounded-2xl md:border md:border-sand/20`} flex flex-col overflow-hidden bg-white`}>
      {/* Inside the split, so the two panes shrink for it on every layout. */}
      <WhatsAppLineBanner className="border-x-0 border-t-0" />
      <div className="flex flex-1 min-h-0 overflow-hidden">
      {/* Left: list. Hidden on mobile when a chat is selected. */}
      <div
        className={`w-full md:w-[360px] shrink-0 border-e border-sand/20 flex-col ${
          recordId ? 'hidden md:flex' : 'flex'
        }`}
      >
        <ChatList selectedRecordId={recordId ?? null} />
      </div>

      {/* Right: detail or placeholder. Hidden on mobile when no chat selected. */}
      <div className={`flex-1 min-w-0 flex-col ${!recordId ? 'hidden md:flex' : 'flex'}`}>
        {recordId ? (
          <ChatDetail key={`${recordId}:${line ?? ''}`} recordId={recordId} line={line} />
        ) : (
          <ChatDetailEmptyPane isAr={isAr} />
        )}
      </div>
      </div>
    </div>
  );
}
