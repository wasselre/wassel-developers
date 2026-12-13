import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronUp } from 'lucide-react';
import { useAppStore, type ChatLineFilter } from '@/stores/appStore';
import { messageInLine } from '../lib/chatLines';
import MessageBubble, { type MessageProjectActions } from './MessageBubble';
import type { ChatMessage } from '@/types';
import { trackedTokenIn } from '@/lib/trackedLinks/text';
import { Button } from '@/components/ui/standard/Button';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { EmptyState, LoadingShapes } from '@/components/ui/standard/States';
import { icons } from '@/components/ui/standard/icons';
import { dayLabel, riyadhDay } from './chatFormat';
import './chats.css';

const PROJECT_LINK_RE = /\/project\?id=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

/** The all_projects id in a project card's «<website>/project?id=…» link. */
function projectIdFromBody(body: string | null | undefined): string | null {
  const m = body ? PROJECT_LINK_RE.exec(body) : null;
  return m?.[1] ? m[1].toLowerCase() : null;
}

/**
 * Scrollable message thread. On mount: calls loadMessagesForChat to fetch
 * the latest page, then scrolls to the bottom. "Load older" button at the
 * top fetches the previous page using `before=<oldest.date>` as cursor.
 *
 * Day separators (Today / Yesterday / weekday day month) group bubbles into
 * chunks — cheap visual anchor when scrolling history. Days are Riyadh calendar
 * days (C4) with Latin digits (B6.1).
 *
 * Design standard: the loading shapes (S2), a failure banner with «إعادة المحاولة» that keeps the thread (S3, W4),
 * an empty line that says what will appear (S1/W6) and «تحميل الرسائل الأقدم» as a secondary button.
 */
export default function MessageThread({
  chatWid,
  line = null,
  renderProjectActions,
}: {
  chatWid: string;
  /** A per-number chat: show only that number's messages (or, for the sales
   *  chat, all but the other numbers'). Null = the whole conversation. */
  line?: ChatLineFilter | null;
  /** Given a project message's all_projects id, return the finder-style actions
   *  to show on that bubble (ChatDetail owns this — it knows the linked client).
   *  Omitted → no project buttons. */
  renderProjectActions?: (projectId: string) => MessageProjectActions | null;
}) {
  const isAr = useAppStore((s) => s.language === 'ar');
  const allMessages = useAppStore((s) => s.chatMessages[chatWid] ?? EMPTY);
  const lineKey = line ? JSON.stringify(line) : '';
  // The store holds the contact's messages from every number; a per-number
  // chat renders its own only.
  const messages = useMemo(
    () => (line ? allMessages.filter((m) => messageInLine(m.device_id, line)) : allMessages),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `line` is tracked through lineKey
    [allMessages, lineKey],
  );
  const loadMessagesForChat = useAppStore((s) => s.loadMessagesForChat);
  const subscribeToChat = useAppStore((s) => s.subscribeToChat);
  const unsubscribeFromChat = useAppStore((s) => s.unsubscribeFromChat);
  useEffect(() => {
    subscribeToChat(chatWid);
    return () => unsubscribeFromChat(chatWid);
  }, [chatWid, subscribeToChat, unsubscribeFromChat]);
  const loadMessageProjects = useAppStore((s) => s.loadMessageProjects);
  const messageProjects = useAppStore((s) => s.messageProjects);
  const loadLinkEngagement = useAppStore((s) => s.loadLinkEngagement);
  const linkEngagement = useAppStore((s) => s.linkEngagement);
  const retryChatMessage = useAppStore((s) => s.retryChatMessage);

  // Group chat: every inbound post shows its sender. Name from that person's own
  // conversation record when we have one, else the phone.
  const isGroup = chatWid.endsWith('@g.us');
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const senderNames = useMemo(() => {
    const out = new Map<string, string>();
    if (!isGroup) return out;
    const chatsModel = models.find((m) => m.name === 'chats');
    for (const r of chatsModel ? records[chatsModel.id] ?? [] : []) {
      const d = r.data as Record<string, unknown>;
      const phone = typeof d.phone === 'string' ? d.phone.replace(/\D/g, '') : '';
      const name = typeof d.name === 'string' ? d.name.trim() : '';
      if (phone && name) out.set(phone, name);
    }
    return out;
  }, [isGroup, models, records]);
  const senderOf = (m: ChatMessage): string | null => {
    if (!isGroup || m.flow !== 'in' || !m.from_phone) return null;
    return senderNames.get(m.from_phone.replace(/\D/g, '')) ?? m.from_phone;
  };

  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<{ message: string; attempt: number } | null>(null);
  const failed = (err: unknown) => {
    console.error('[MessageThread] load failed:', err);
    // Never the raw error (W5): what happened, what is safe, what to do (W4).
    setError((current) => ({
      message: isAr ? 'تعذّر تحميل الرسائل. ما يظهر هنا محفوظ؛ أعد المحاولة.' : 'Could not load the messages. What shows here is kept; try again.',
      attempt: (current?.attempt ?? 0) + 1,
    }));
  };
  const [reloadKey, setReloadKey] = useState(0);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const prevScrollHeightRef = useRef<number | null>(null);
  // Whether the user is anchored at the newest message. While pinned, any
  // content growth (new messages, media blobs resolving from their fixed-
  // height skeletons into taller images/videos) re-scrolls to the bottom.
  // Scrolling up unpins so reading history is never yanked away.
  const pinnedRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const lastSizeRef = useRef('');

  // Initial load on mount / chat switch. Resets loading / error state so a
  // page reused via React key doesn't keep stale flags.
  //
  // INSTANT PAINT (2026-08-24): loadMessagesForChat hydrates the thread
  // synchronously (in-memory copy from an earlier open, else the appLocalStorage
  // thread cache) BEFORE its network round-trip — so by the time the call
  // returns control to us via the microtask below, a previously-seen thread is
  // already in the store. The spinner shows only when there is genuinely
  // nothing to paint (first-ever open of a thread on this device); otherwise
  // the messages render immediately and the fetch corrects them quietly —
  // the native-messaging-app model.
  useEffect(() => {
    pinnedRef.current = true;
    lastScrollTopRef.current = 0;
    setError(null);
    // Load message→project links so project messages get their action buttons.
    void loadMessageProjects(chatWid);
    void loadLinkEngagement(chatWid);
    const p = loadMessagesForChat(chatWid, { size: 50, line });
    // The synchronous hydration inside the call above has already run.
    setLoading((useAppStore.getState().chatMessages[chatWid] ?? []).length === 0);
    void (async () => {
      try {
        const res = await p;
        setHasMore(res.hasMore);
      } catch (err) {
        failed(err);
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `line` is tracked through lineKey
  }, [chatWid, lineKey, loadMessagesForChat, loadMessageProjects, loadLinkEngagement, reloadKey]);

  // Tracked links: the engagement numbers move while the thread is open (the
  // customer is looking at the page right now), and a message sent a moment
  // ago carries a token we have never loaded. Refresh every minute, and at once
  // when an unknown token appears.
  const trackedTokens = useMemo(() => {
    const out: string[] = [];
    for (const m of messages) {
      if (m.flow !== 'out' || m.kind !== 'text') continue;
      const t = trackedTokenIn(m.body);
      if (t) out.push(t);
    }
    return out;
  }, [messages]);
  const hasUnknownToken = trackedTokens.some((t) => !linkEngagement[t]);
  useEffect(() => {
    if (trackedTokens.length === 0) return;
    const timer = window.setInterval(() => void loadLinkEngagement(chatWid), 60_000);
    return () => window.clearInterval(timer);
  }, [chatWid, trackedTokens.length, loadLinkEngagement]);
  useEffect(() => {
    if (!hasUnknownToken) return;
    // The link row is written just before the message is sent; give the send a
    // few seconds to land, then read.
    const timer = window.setTimeout(() => void loadLinkEngagement(chatWid), 4_000);
    return () => window.clearTimeout(timer);
  }, [chatWid, hasUnknownToken, trackedTokens.length, loadLinkEngagement]);

  // Scroll-to-bottom on fresh load / new messages while pinned. When we
  // append older history via "Load older", we instead preserve scroll
  // position — see loadOlder().
  useLayoutEffect(() => {
    if (loading || loadingOlder) return;
    const el = scrollRef.current;
    if (!el) return;
    if (prevScrollHeightRef.current != null) {
      // Older-history append: restore scroll position so the user stays
      // on the same message that was at the top before.
      el.scrollTop = el.scrollHeight - prevScrollHeightRef.current;
      prevScrollHeightRef.current = null;
    } else if (pinnedRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, loading, loadingOlder]);

  // Content settles AFTER the initial scroll-to-bottom: media bubbles swap
  // fixed-height skeletons for the real (taller) image/video when their
  // authenticated blob fetch resolves, and a fresh-cache load reflows every
  // bubble when the webfont arrives. None of that touches `messages`,
  // so the effect above never re-runs and the thread ends up scrolled short
  // of the newest message. Re-anchor to the bottom whenever the content OR
  // the container resizes, as long as the user is pinned there.
  useEffect(() => {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!el || !content) return;
    const observer = new ResizeObserver(() => {
      if (pinnedRef.current && prevScrollHeightRef.current == null) {
        el.scrollTop = el.scrollHeight;
      }
      lastSizeRef.current = `${el.scrollHeight}:${el.clientHeight}`;
    });
    observer.observe(content);
    // The container too: the card is 60vh, so a window resize changes
    // clientHeight without any content change.
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Unpin ONLY on an upward scroll (the user moving away from the bottom).
  // Judging by distance alone misfired: content growing below the viewport
  // increases the distance without any user intent, and a scroll event from
  // a browser-side adjustment would then read as "user scrolled up" and
  // block the ResizeObserver from re-anchoring (live bug 2026-07-04 — a
  // hard refresh re-downloaded the webfont, the post-pin reflow fired exactly
  // such an event, and the newest message stayed below the fold).
  // A scroll that comes with a new size is the browser's own too: a turned
  // tablet or a folded side menu changes both the thread and its bubbles.
  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const prev = lastScrollTopRef.current;
    lastScrollTopRef.current = el.scrollTop;
    const size = `${el.scrollHeight}:${el.clientHeight}`;
    const resized = size !== lastSizeRef.current;
    lastSizeRef.current = size;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (dist < 60) {
      pinnedRef.current = true;
    } else if (el.scrollTop < prev - 1 && !resized) {
      pinnedRef.current = false;
    }
  };

  const loadOlder = async () => {
    const oldest = messages.find(m => m.kind !== 'reaction' && !m.pending && !m.id.startsWith('pending:'));
    if (!oldest || loadingOlder) return;
    setLoadingOlder(true);
    const el = scrollRef.current;
    if (el) prevScrollHeightRef.current = el.scrollHeight;
    try {
      const res = await loadMessagesForChat(chatWid, { before: oldest.date, beforeId: oldest.id, size: 50, line });
      setHasMore(res.hasMore);
    } catch (err) {
      failed(err);
    } finally {
      setLoadingOlder(false);
    }
  };

  // Reactions are stored as their own rows pointing at the message they were
  // placed on (`quoted.wid`). They must NOT render as standalone bubbles —
  // split them out and hand each target message its emojis so the bubble can
  // show them as a badge, the way WhatsApp does.
  const { conversational, reactionsByTarget } = useMemo(() => {
    const byTarget = new Map<string, ChatMessage[]>();
    const rest: ChatMessage[] = [];
    for (const m of messages) {
      const targetWid = m.kind === 'reaction' ? m.quoted?.wid : undefined;
      if (targetWid) {
        const list = byTarget.get(targetWid);
        if (list) list.push(m);
        else byTarget.set(targetWid, [m]);
      } else if (m.kind !== 'reaction') {
        rest.push(m);
      }
      // A reaction with no resolvable target is dropped rather than shown as a
      // stray bubble — it carries no meaning on its own.
    }
    return { conversational: rest, reactionsByTarget: byTarget };
  }, [messages]);

  const grouped = useMemo(() => groupByDay(conversational, isAr ? 'ar' : 'en'), [conversational, isAr]);

  return (
    // h-full: fill whatever the parent allocates. ChatDetail wraps this in a
    // flex-1 min-h-0 overflow-hidden slot BELOW the conversation header — the
    // header's height varies with the linked client's preference chips. A
    // fixed height here (the old 60vh) overflowed that slot whenever the
    // header was tall, and overflow-hidden CLIPPED the bottom of this card —
    // hiding the newest message even though the thread was scrolled to the
    // bottom (live bug 2026-07-04, root cause of "the last message doesn't
    // show").
    // Mobile: a plain full-bleed scroll area (the thread IS the screen).
    // Desktop (md+): the framed card, matching the rest of the split view.
    <div className="chats-thread">
      {/* Scrollable region. The inner div exists so the ResizeObserver can
          watch content height — observing the scroll container itself only
          reports its border box. overflow-anchor:none disables the
          browser's native scroll anchoring: this component IS the anchoring
          authority (pin-to-bottom + the load-older restore), and Chrome's
          own adjustments during content reflow fired scroll events that
          read as user scrolls and broke the pin. */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="chats-thread__scroll"
        style={{ overflowAnchor: 'none' }}
        role="log"
        aria-label={isAr ? 'رسائل المحادثة' : 'Conversation messages'}
      >
        <div ref={contentRef} className="chats-thread__content">
          {/* Head: loading or load-older */}
          {loading && <LoadingShapes variant="list" rows={4} label={isAr ? 'جارٍ تحميل الرسائل...' : 'Loading messages…'} />}
          {!loading && hasMore && (
            <div className="chats-thread__older">
              <Button tone="secondary" icon={<ChevronUp />} busy={loadingOlder} onClick={loadOlder}>
                {isAr ? 'تحميل الرسائل الأقدم' : 'Load older messages'}
              </Button>
            </div>
          )}

          {error && (
            <FailureBanner
              message={error.message}
              attempt={error.attempt}
              onRetry={() => { setError(null); setReloadKey((k) => k + 1); }}
              onClose={() => setError(null)}
            />
          )}

          {!loading && !error && messages.length === 0 && (
            <EmptyState
              icon={icons.whatsapp}
              message={isAr ? 'لا توجد رسائل في هذه المحادثة بعد. تظهر هنا الرسائل المرسلة والواردة.' : 'No messages in this conversation yet. Sent and received messages appear here.'}
            />
          )}

          {/* Grouped bubbles */}
          {grouped.map((group) => (
            <div key={group.key} className="chats-thread__day">
              <DaySeparator label={group.label} />
              {group.messages.map((m) => {
                // Project buttons ride on the TEXT bubble of a project message —
                // project id from the optimistic send (m.project_id), the
                // chat_message_projects link (messageProjects[wid]), or the
                // project link every project card carries in its body. The last
                // one covers a card that arrives LIVE: its link row is written a
                // moment after the message, so the per-chat link load (on open)
                // never saw it — the bot's cards showed no buttons until a reload.
                // A tracked message no longer carries the website link — its token
                // resolves the project instead.
                const token = m.kind === 'text' && m.flow === 'out' ? trackedTokenIn(m.body) : null;
                const tracked = token ? (linkEngagement[token] ?? null) : undefined;
                const projectId = m.kind === 'text'
                  ? (m.project_id ?? messageProjects[m.id] ?? tracked?.project_id ?? (m.flow === 'out' ? projectIdFromBody(m.body) : null))
                  : null;
                const projectActions =
                  projectId && renderProjectActions ? renderProjectActions(projectId) : null;
                return (
                  <MessageBubble
                    key={m.id}
                    message={m}
                    isAr={isAr}
                    reactions={reactionsByTarget.get(m.id)}
                    // Bound to THIS conversation's wid, so a retry can never land
                    // in a chat the user has since switched to.
                    onRetry={m.flow === 'out' ? () => void retryChatMessage(chatWid, m.id) : undefined}
                    projectActions={projectActions}
                    linkEngagement={tracked}
                    senderLabel={senderOf(m)}
                  />
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function DaySeparator({ label }: { label: string }) {
  return (
    <div className="chats-day-row">
      <span className="chats-day">{label}</span>
    </div>
  );
}

interface DayGroup {
  key: string;
  label: string;
  messages: ChatMessage[];
}

/** Riyadh calendar days (C4): a message at 1 am Riyadh time belongs to that day, wherever the browser is. */
function groupByDay(messages: ChatMessage[], language: 'ar' | 'en'): DayGroup[] {
  const groups: DayGroup[] = [];
  const now = new Date();
  for (const m of messages) {
    let key: string;
    try {
      key = riyadhDay(m.date);
    } catch {
      key = 'unknown';
    }
    const last = groups[groups.length - 1];
    if (last && last.key === key) {
      last.messages.push(m);
    } else {
      groups.push({ key, label: key === 'unknown' ? '' : dayLabel(key, language, now), messages: [m] });
    }
  }
  return groups;
}

// Stable empty-array reference so selector returns the same identity when
// the chat has no messages yet — prevents unnecessary re-renders.
const EMPTY: ChatMessage[] = [];
