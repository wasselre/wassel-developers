import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FileText, Image as ImageIcon, Mic, Video, MapPin, Sticker, Download, Loader2, AlertCircle, MessageSquare, ListChecks,
  User, RotateCcw, Building2, BookmarkPlus, Check, LayoutGrid, Phone, Lock, Ban, Bell, type LucideIcon,
} from 'lucide-react';
import AckIndicator from './AckIndicator';
import LinkEngagementChip from './LinkEngagementChip';
import { initialMediaState, loadMedia, mediaLine, type MediaState } from '@/lib/chat/mediaBlobs';
import { useAppStore } from '@/stores/appStore';
import type { ChatMessage, TrackedLinkEngagement } from '@/types';
import { Button } from '@/components/ui/standard/Button';
import { Num } from '@/components/ui/standard/Num';
import { clockTime, fileSize } from './chatFormat';
import FileName from './FileName';
import './chats.css';

/**
 * One message bubble. Outbound on the end side (sand), inbound on the start side (white with a hairline).
 * Alignment is keyed off `flow`, not document direction — an Arabic message from "you" still appears on the
 * outbound side in RTL mode.
 *
 * Renders inline media via an authenticated blob fetch (see
 * useMediaBlob). Download URLs never leave the server; <img src> would
 * bypass the auth header and can't access the Haberchat token anyway.
 * Documents download only when tapped (see DocumentChip).
 *
 * Design standard: named colours only (B1), 16 px text with 14 px earth meta (B2.2, B1.7), Latin digits and Riyadh
 * time (B6.1, C4), lucide icons hidden from screen readers instead of emoji (B5), a failed send in words with
 * «إعادة المحاولة» as a real button (W4), and the project actions as standard buttons with one reason line when
 * they need a linked client (W7).
 */
/** Finder-style actions for a PROJECT message, resolved by the thread's owner
 *  (ChatDetail) which knows the linked client. Rendered as a button strip under
 *  the project message so the rep can act on it right in the conversation. */
export interface MessageProjectActions {
  onDetails: () => void;
  onAddOption: () => void;
  onUnits: () => void;
  /** Whether this chat is linked to a client — the client-dependent buttons
   *  (add option / units) are disabled with a hint when false. */
  clientLinked: boolean;
  /** Already in the client's options — the add button shows a saved state. */
  saved: boolean;
  /** An add is in flight. */
  saving: boolean;
  /** What the last add said, on the strip itself (a refusal, or a project eliminated earlier); never a toast. */
  notice?: string | null;
}

export default function MessageBubble({
  message,
  isAr,
  reactions,
  onRetry,
  projectActions,
  linkEngagement,
  senderLabel,
}: {
  message: ChatMessage;
  isAr: boolean;
  /** Reaction rows whose `quoted.wid` targets THIS message (see MessageThread). */
  reactions?: ChatMessage[];
  /** Re-send THIS message. Supplied for outbound bubbles only; rendered as an
   *  explicit Retry action once the bubble has gone `ack: 'failed'`. */
  onRetry?: () => void;
  /** When set, this is a PROJECT message — render the finder-style action strip. */
  projectActions?: MessageProjectActions | null;
  /** When the message carries a tracked link: what the customer did with it.
   *  `undefined` = not a tracked message; `null` = tracked, not loaded yet. */
  linkEngagement?: TrackedLinkEngagement | null;
  /** Group chats only: who wrote this inbound post (name, else phone). */
  senderLabel?: string | null;
}) {
  const isOut = message.flow === 'out';
  const failed = isOut && message.ack === 'failed';
  const dir = isAr ? 'rtl' : 'ltr';

  // WhatsApp system events (privacy notices, call logs, E2E notices, deleted
  // messages…) aren't conversational messages — Haberchat delivers them
  // without a text body. Render a centered, muted notice instead of an empty
  // left/right bubble that would otherwise show a bare `[kind]` placeholder.
  const notice = systemNotice(message, isAr);
  if (notice) {
    const NoticeIcon = notice.icon;
    return (
      <div className="chats-notice-row">
        <span dir={dir} className="chats-notice">
          {NoticeIcon && <NoticeIcon aria-hidden="true" className="chats-notice__icon" />}
          <span dir="auto">{notice.text}</span>
        </span>
      </div>
    );
  }

  return (
    <div className={`chats-bubble-row chats-bubble-row--${isOut ? 'out' : 'in'}`}>
      {/* Column wrapper so any reaction badge hangs off the bubble's bottom
          edge on the same side, instead of becoming its own bubble. */}
      <div className="chats-bubble-column">
        <div dir={dir} className={`chats-bubble currency-letters chats-bubble--${isOut ? 'out' : 'in'}${failed ? ' chats-bubble--failed' : ''}`}>
          {senderLabel && <div className="chats-bubble__sender" dir="auto">{senderLabel}</div>}

          {message.quoted && (
            <div className="chats-bubble__quote">
              <div className="chats-bubble__quote-label">{isAr ? 'ردًّا على:' : 'Replying to:'}</div>
              <div className="chats-bubble__quote-text" dir="auto">{message.quoted.body ?? `[${message.quoted.kind}]`}</div>
            </div>
          )}

          <MessageBody message={message} isAr={isAr} />

          {projectActions && <ProjectActionStrip actions={projectActions} isAr={isAr} />}

          {linkEngagement !== undefined && <LinkEngagementChip engagement={linkEngagement} isAr={isAr} />}

          {/* A failed send is stated in words, not just a tick colour, and stays
              one click from going out again. The text is never discarded — the
              bubble IS the copy of it. */}
          {failed && (
            <div className="chats-bubble__failed" role="status">
              <span className="chats-bubble__failed-title">{isAr ? 'لم تُرسل' : 'Not sent'}</span>
              {message.send_error && <span>{sendErrorText(message.send_error, isAr)}</span>}
              {onRetry && (
                <Button tone="secondary" icon={<RotateCcw />} onClick={onRetry}>
                  {isAr ? 'إعادة المحاولة' : 'Retry'}
                </Button>
              )}
            </div>
          )}

          <div className="chats-bubble__meta">
            <Num>{clockTime(message.date, isAr ? 'ar' : 'en')}</Num>
            <AckIndicator message={message} isAr={isAr} />
          </div>
        </div>
        {reactions && reactions.length > 0 && <ReactionBadge reactions={reactions} isAr={isAr} />}
      </div>
    </div>
  );
}

/**
 * WhatsApp-style reaction pill hanging off the bubble's bottom edge. Identical
 * emojis are aggregated with a count (several people can send the same one).
 * The emoji are the customer's own message content, not interface icons.
 */
function ReactionBadge({ reactions, isAr }: { reactions: ChatMessage[]; isAr: boolean }) {
  const counts = new Map<string, number>();
  for (const r of reactions) {
    const emoji = (r.body ?? '').trim();
    if (!emoji) continue;
    counts.set(emoji, (counts.get(emoji) ?? 0) + 1);
  }
  if (counts.size === 0) return null;
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      title={isAr ? `${total} تفاعل` : `${total} reaction${total > 1 ? 's' : ''}`}
      className="chats-reactions"
    >
      {[...counts.entries()].map(([emoji, n]) => (
        <span key={emoji} className="chats-reactions__item">
          {emoji}
          {n > 1 && <Num className="chats-reactions__count">{n}</Num>}
        </span>
      ))}
    </div>
  );
}

// ─── Project action strip ───────────────────────────────────────────

/**
 * Finder-style quick actions under a project message, so the rep can act on the
 * project without leaving the chat: open its details, add it to the client's
 * options, or browse/send its units. Add-option and Units need a linked client —
 * disabled with one reason line otherwise (per operator choice, 2026-09-27; W7).
 */
function ProjectActionStrip({ actions, isAr }: { actions: MessageProjectActions; isAr: boolean }) {
  const noClientHint = isAr ? 'اربط عميلاً بالمحادثة أولاً' : 'Link a client to this chat first';
  return (
    <div className="chats-bubble__actions">
      <div className="chats-bubble__action-row">
        <Button tone="secondary" icon={<Building2 />} onClick={actions.onDetails}>
          {isAr ? 'تفاصيل المشروع' : 'Project details'}
        </Button>
        <Button
          tone="secondary"
          icon={actions.saved ? <Check /> : <BookmarkPlus />}
          busy={actions.saving}
          onClick={actions.onAddOption}
          disabled={!actions.clientLinked || actions.saved}
          className={actions.saved ? 'chats-bubble__saved' : undefined}
        >
          {actions.saved
            ? (isAr ? 'ضمن خيارات العميل' : 'In client options')
            : (isAr ? 'إضافة لخيارات العميل' : 'Add to client options')}
        </Button>
        <Button tone="secondary" icon={<LayoutGrid />} onClick={actions.onUnits} disabled={!actions.clientLinked}>
          {isAr ? 'الوحدات' : 'Units'}
        </Button>
      </div>
      {!actions.clientLinked && <p className="chats-bubble__reason">{noClientHint}</p>}
      {actions.notice && <p className="chats-bubble__reason chats-bubble__reason--notice" role="status">{actions.notice}</p>}
    </div>
  );
}

// ─── Body ───────────────────────────────────────────────────────────

function MessageBody({ message, isAr }: { message: ChatMessage; isAr: boolean }) {
  const hasMedia = !!message.media_file_id;

  if (hasMedia) {
    return <MediaRenderer message={message} isAr={isAr} />;
  }

  if (message.body) {
    return <p className="chats-bubble__text" dir="auto">{message.body}</p>;
  }

  // No body, no media — non-text kinds without an attachment (location,
  // sticker, system event, etc.). Show a generic icon chip.
  const { Icon, labelAr, labelEn } = iconFor(message.kind);
  return (
    <div className="chats-kind">
      <span className="chats-kind__icon" aria-hidden="true"><Icon /></span>
      <span className="chats-kind__label">{isAr ? labelAr : labelEn}</span>
    </div>
  );
}

// ─── Media renderer ─────────────────────────────────────────────────

function Caption({ text }: { text: string | null }) {
  return text ? <p className="chats-bubble__text chats-bubble__caption" dir="auto">{text}</p> : null;
}

function MediaRenderer({ message, isAr }: { message: ChatMessage; isAr: boolean }) {
  // Message media lives in Haberchat's DEVICE-scoped namespace (separate
  // from the ACCOUNT-scoped /v1/files/ where our template pre-uploads
  // go). Haberchat even re-ids the file during send (e.g. transcoding
  // audio/ogg → audio/mp3) and the new id is only resolvable with the
  // deviceId. The message's own line comes first: one contact can write on
  // several lines while the chat record keeps the first line it met, and the
  // server only serves a file through the line its message came in on
  // (whatsappChatAccess.ts), so the record's line answered 403 "Media access
  // is not permitted". The chat record's line is the fallback for old cached
  // copies without device_id.
  const recordDevice = useAppStore((s) => {
    const chatsModel = s.models.find((m) => m.name === 'chats');
    if (!chatsModel) return undefined;
    const rec = (s.records[chatsModel.id] ?? []).find((r) =>
      ((r.data as Record<string, unknown>).wid as string | undefined) === message.chat_wid,
    );
    // mediaLine (deviceIdString): legacy webhook-created records can carry the whole
    // device object here — a raw cast broke the media URL.
    return rec ? (rec.data as Record<string, unknown>).device_id : undefined;
  });
  const deviceId = mediaLine(message.device_id, recordDevice);

  const mime = message.media_mime ?? '';
  const kind = message.kind;
  const isImage = kind === 'image' || mime.startsWith('image/');
  const isVideo = kind === 'video' || mime.startsWith('video/');
  const isAudio = kind === 'audio' || mime.startsWith('audio/');
  // Images, video and audio load with the bubble; anything else is a
  // document, which waits for a tap.
  const media = useMediaBlob(message.media_file_id, deviceId, message.chat_wid, !isImage && !isVideo && !isAudio);
  const { url, status, error } = media;
  const caption = message.media_caption ?? message.body ?? null;

  const states = (compact = false) => (
    <>
      {status === 'loading' && <MediaLoadingSkeleton compact={compact} isAr={isAr} />}
      {status === 'error' && <MediaErrorRow message={error} isAr={isAr} />}
      {status === 'unavailable' && <MediaUnavailableRow isAr={isAr} />}
    </>
  );

  // Image
  if (isImage) {
    return (
      <div className="chats-media">
        {states()}
        {status === 'ready' && url && (
          <a href={url} target="_blank" rel="noreferrer" className="chats-media__link">
            <img src={url} alt={caption ?? (isAr ? 'صورة' : 'Image')} className="chats-media__image" loading="lazy" />
          </a>
        )}
        <Caption text={caption} />
      </div>
    );
  }

  // Video
  if (isVideo) {
    return (
      <div className="chats-media">
        {states()}
        {status === 'ready' && url && <video src={url} controls className="chats-media__video" />}
        <Caption text={caption} />
      </div>
    );
  }

  // Audio — compact inline player + voice-note transcription (fal wizper).
  if (isAudio) {
    return (
      <div className="chats-media">
        {states(true)}
        {status === 'ready' && url && (
          // Definite width, NOT w-full: the bubble sizes to its content, so a
          // percentage width on the only child is circular and collapsed the
          // player to ~27px (voice notes looked broken though the audio itself
          // decoded fine — readyState 4, real duration). Reported live 2026-07-19.
          <audio src={url} controls className="chats-media__audio" aria-label={isAr ? 'رسالة صوتية' : 'Voice note'} />
        )}
        <AudioTranscript message={message} isAr={isAr} />
        <Caption text={caption} />
      </div>
    );
  }

  return <DocumentChip message={message} isAr={isAr} media={media} caption={caption} />;
}

/**
 * Document / generic file — a download chip. Nothing is downloaded until it
 * is tapped (see mediaBlobs.ts): the name and size show straight away; a tap
 * shows a spinner and saves the file the moment it arrives. From then on the
 * chip links to the bytes already in memory, so another tap saves them again
 * without downloading.
 */
function DocumentChip({ message, isAr, media, caption }: {
  message: ChatMessage;
  isAr: boolean;
  media: MediaBlob;
  caption: string | null;
}) {
  const { url, status, error, load } = media;
  const name = documentName(message, isAr);
  const link = useRef<HTMLAnchorElement>(null);
  // Set by the tap that asked for the file, which is then saved once, on arrival.
  const saveOnArrival = useRef(false);

  useEffect(() => {
    if (status === 'loading') return;
    if (status === 'ready' && saveOnArrival.current) link.current?.click();
    saveOnArrival.current = false;
  }, [status]);

  const chip = (
    <>
      <span className={`chats-doc__icon${status === 'error' ? ' chats-doc__icon--failed' : ''}`} aria-hidden="true">
        {status === 'loading'
          ? <Loader2 className="animate-spin" />
          : status === 'error'
            ? <AlertCircle />
            : <FileText />}
      </span>
      <span className="chats-doc__copy">
        <span className="chats-doc__name"><FileName name={name.label} /></span>
        <span className="chats-doc__meta">
          <Num>{fileSize(message.media_size, isAr ? 'ar' : 'en')}</Num>
          {status === 'error' && <span className="chats-doc__error"> · {error}</span>}
          {status === 'unavailable' && <span> · {isAr ? 'لم يعد الملف محفوظًا على واتساب' : 'No longer stored on WhatsApp'}</span>}
        </span>
      </span>
      {status !== 'loading' && status !== 'unavailable' && <Download aria-hidden="true" className="chats-doc__download-icon" />}
    </>
  );

  return (
    <div className="chats-media">
      {status === 'ready' && url ? (
        // Always `download`, never a new tab: the first click is ours, made
        // when the bytes arrive, maybe seconds after the tap, and browsers
        // block a late new tab but let a download through.
        <a ref={link} href={url} download={name.saveAs} target="_blank" rel="noreferrer" className="chats-doc">
          {chip}
        </a>
      ) : (
        <button
          type="button"
          onClick={() => {
            saveOnArrival.current = true;
            load();
          }}
          disabled={status === 'loading' || status === 'unavailable'}
          aria-busy={status === 'loading'}
          className="chats-doc"
        >
          {chip}
        </button>
      )}
      <Caption text={caption} />
    </div>
  );
}

/**
 * Voice-note transcription, shown under the audio player. The bytes are always
 * playable (durable mirror); this is the machine-read text so a rep can skim a
 * voice note without listening and the AI can act on it. `pending` shows a
 * spinner while the worker runs; `failed` is a muted note, never red — nothing
 * is broken and there's nothing for the rep to do. `none` (silent clip) shows
 * nothing.
 */
function AudioTranscript({ message, isAr }: { message: ChatMessage; isAr: boolean }) {
  const status = message.transcript_status;
  const text = (message.transcript ?? '').trim();

  if (status === 'pending') {
    return (
      <div className="chats-transcript-note" role="status">
        <Loader2 aria-hidden="true" className="animate-spin chats-transcript-note__icon" />
        <span>{isAr ? 'جارٍ تحويل الرسالة الصوتية إلى نص…' : 'Transcribing voice note…'}</span>
      </div>
    );
  }

  if (status === 'done' && text) {
    // Follow the DETECTED language of the speech, not the UI language — a rep on
    // an English UI still reads an Arabic voice note right-to-left.
    const dir = message.transcript_lang === 'en' ? 'ltr' : message.transcript_lang === 'ar' ? 'rtl' : (isAr ? 'rtl' : 'ltr');
    return (
      <div className="chats-transcript">
        <div className="chats-transcript__label">
          <Mic aria-hidden="true" className="chats-transcript-note__icon" />
          <span>{isAr ? 'النص' : 'Transcript'}</span>
        </div>
        <p dir={dir} className="chats-transcript__text">{text}</p>
      </div>
    );
  }

  // Not a failure: the company's plan does not include transcription (AI-22 r1).
  if (status === 'not_offered') {
    return <div className="chats-transcript-note">{isAr ? 'تحويل الصوت إلى نص ليس ضمن باقتك' : 'Not in your plan'}</div>;
  }

  if (status === 'failed') {
    return <div className="chats-transcript-note">{isAr ? 'تعذّر تحويل الصوت إلى نص' : 'Could not transcribe audio'}</div>;
  }

  return null;
}

// ─── Media fetching hook ────────────────────────────────────────────

type MediaBlob = MediaState & { load: () => void };

/**
 * A bubble's media as a blob: URL, through the shared in-memory cache (see
 * mediaBlobs.ts). Fetches as the bubble renders, unless `onDemand`: then
 * nothing is requested until load() — the tap on a document. load() after a
 * failure tries again; a file that is cached, gone or already downloading is
 * never fetched twice.
 */
function useMediaBlob(fileId: string | null, deviceId: string | undefined, chatWid: string | undefined, onDemand: boolean): MediaBlob {
  const [requests, setRequests] = useState(0);
  const initial = useMemo(
    () => initialMediaState(fileId, deviceId, onDemand && requests === 0),
    [fileId, deviceId, onDemand, requests],
  );
  const [state, setState] = useState<MediaState>(initial);

  useEffect(() => {
    setState(initial);
    if (initial.status !== 'loading' || !fileId) return;
    let cancelled = false;
    void loadMedia(fileId, deviceId, chatWid).then((next) => {
      if (!cancelled) setState(next);
    });
    return () => {
      cancelled = true;
    };
  }, [fileId, deviceId, chatWid, initial]);

  const load = useCallback(() => setRequests((n) => n + 1), []);
  return { ...state, load };
}

// ─── Helpers ────────────────────────────────────────────────────────

function MediaLoadingSkeleton({ compact = false, isAr }: { compact?: boolean; isAr: boolean }) {
  return (
    <div className={`chats-media__loading${compact ? ' chats-media__loading--compact' : ''}`} role="status">
      <Loader2 aria-hidden="true" className="animate-spin" />
      <span className="standard-visually-hidden">{isAr ? 'جارٍ تحميل الملف' : 'Loading the file'}</span>
    </div>
  );
}

/**
 * A Haberchat-era attachment. The provider's account is gone (its file endpoint
 * 403s on every id), so these bytes are not coming back — this is a statement
 * of fact, not a failure to retry. Deliberately muted rather than red: nothing
 * is broken and there is nothing for the rep to do.
 */
function MediaUnavailableRow({ isAr }: { isAr: boolean }) {
  return (
    <div className="chats-media__state">
      <FileText aria-hidden="true" className="chats-media__state-icon" />
      <div>
        <div className="chats-media__state-title">{isAr ? 'مرفق قديم غير متاح' : 'Older attachment unavailable'}</div>
        <div>{isAr ? 'لم يعد الملف محفوظًا على واتساب' : 'The file is no longer stored on WhatsApp'}</div>
      </div>
    </div>
  );
}

function MediaErrorRow({ message, isAr }: { message: string | null; isAr: boolean }) {
  return (
    <div className="chats-media__state chats-media__state--failed" role="alert">
      <AlertCircle aria-hidden="true" className="chats-media__state-icon" />
      <div>
        <div className="chats-media__state-title">{isAr ? 'تعذّر تحميل الملف' : 'Could not load file'}</div>
        {message && <div className="chats-media__state-detail">{message}</div>}
      </div>
    </div>
  );
}

function iconFor(kind: string): { Icon: LucideIcon; labelAr: string; labelEn: string } {
  switch (kind) {
    case 'image': return { Icon: ImageIcon, labelAr: 'صورة', labelEn: 'Image' };
    case 'video': return { Icon: Video, labelAr: 'فيديو', labelEn: 'Video' };
    case 'audio': return { Icon: Mic, labelAr: 'رسالة صوتية', labelEn: 'Audio' };
    case 'document': return { Icon: FileText, labelAr: 'مستند', labelEn: 'Document' };
    case 'sticker': return { Icon: Sticker, labelAr: 'ملصق', labelEn: 'Sticker' };
    case 'location': return { Icon: MapPin, labelAr: 'موقع', labelEn: 'Location' };
    // Conversational kinds WhatsApp delivers without a plain-text body — show
    // a friendly label instead of a raw `[kind]` token.
    case 'interactive': return { Icon: MessageSquare, labelAr: 'رسالة تفاعلية', labelEn: 'Interactive message' };
    case 'template': return { Icon: FileText, labelAr: 'رسالة قالب', labelEn: 'Template message' };
    case 'poll': return { Icon: ListChecks, labelAr: 'استطلاع', labelEn: 'Poll' };
    case 'contact':
    case 'vcard': return { Icon: User, labelAr: 'جهة اتصال', labelEn: 'Contact' };
    default: return { Icon: MessageSquare, labelAr: 'رسالة', labelEn: 'Message' };
  }
}

// WhatsApp / Haberchat system-event kinds — delivered without a text body.
// Rendered as a centered notice, not a conversation bubble. Verified against
// the live Haberchat API: e.g. a `notification_template` with subtype
// `biz_privacy_mode_init_fb` is WhatsApp's "another company manages this chat"
// privacy notice; `call_log` rows carry no body either.
const SYSTEM_KINDS = new Set([
  'notification_template',
  'call_log',
  'e2e_notification',
  'notification',
  'gp2',
  'protocol',
  'ciphertext',
  'revoked',
]);

/** A system notice's words and its icon (B5.3: an icon, never an emoji). */
function systemNotice(message: ChatMessage, isAr: boolean): { text: string; icon: LucideIcon | null } | null {
  if (!SYSTEM_KINDS.has(message.kind)) return null;
  // If a system message unexpectedly carries a real body, prefer showing it.
  if (message.body && message.body.trim()) return { text: message.body, icon: null };

  const sub = (message.subtype ?? '').toLowerCase();

  if (message.kind === 'call_log') {
    const video = sub.includes('video');
    if (isAr) return { text: video ? 'مكالمة فيديو' : 'مكالمة صوتية', icon: video ? Video : Phone };
    return { text: video ? 'Video call' : 'Voice call', icon: video ? Video : Phone };
  }

  // Business "another company manages this chat" privacy notices.
  if (sub.startsWith('biz_privacy_mode')) {
    return {
      text: isAr ? 'يعمل هذا النشاط التجاري مع شركة أخرى لإدارة هذه المحادثة.' : 'This business works with another company to manage this chat.',
      icon: Lock,
    };
  }

  if (message.kind === 'e2e_notification' || sub.includes('e2e') || sub.includes('encrypt')) {
    return { text: isAr ? 'الرسائل مشفّرة تمامًا من طرف إلى طرف.' : 'Messages are end-to-end encrypted.', icon: Lock };
  }

  if (message.kind === 'revoked') {
    return { text: isAr ? 'تم حذف هذه الرسالة' : 'This message was deleted', icon: Ban };
  }

  // Generic WhatsApp system notification (unknown subtype).
  return { text: isAr ? 'إشعار من واتساب' : 'WhatsApp notification', icon: Bell };
}

/**
 * A document's name for the chip and for the saved file: its own name as
 * WhatsApp records it, else its type — «مستند PDF» / "PDF document". Never the
 * storage ref (`wf_<session>/<message>.pdf`), which is all an older row has.
 */
function documentName(message: ChatMessage, isAr: boolean): { label: string; saveAs: string } {
  const own = message.media_filename?.trim();
  const ext = documentExtension(message);
  if (own) return { label: own, saveAs: ext && !own.toLowerCase().endsWith(`.${ext}`) ? `${own}.${ext}` : own };
  const type = ext?.toUpperCase();
  if (isAr) return { label: type ? `مستند ${type}` : 'مستند', saveAs: ext ? `مستند.${ext}` : 'مستند' };
  return { label: type ? `${type} document` : 'Document', saveAs: ext ? `document.${ext}` : 'document' };
}

/** The file type as an extension: from the document's name, else the stored
 *  file's (`…/3EB0….pdf`), else the MIME subtype when it is a short one. */
function documentExtension(message: ChatMessage): string | null {
  for (const name of [message.media_filename, message.media_file_id]) {
    const match = name ? /\.([A-Za-z0-9]{1,5})$/.exec(name.trim()) : null;
    if (match) return match[1]!.toLowerCase();
  }
  const subtype = message.media_mime?.split('/')[1];
  return subtype && /^[a-z0-9]{1,5}$/.test(subtype) ? subtype : null;
}

/** Meta's reason for refusing a message on an official line, in the person's words. */
function sendErrorText(error: NonNullable<ChatMessage['send_error']>, isAr: boolean): string {
  switch (error.code) {
    case 131047:
      return isAr ? 'مضى أكثر من 24 ساعة على آخر رسالة من العميل؛ أرسل قالباً معتمداً.' : 'More than 24 hours since the customer wrote; send an approved template.';
    case 131026:
      return isAr ? 'تعذر توصيل الرسالة لهذا الرقم.' : 'WhatsApp could not deliver to this number.';
    case 131049:
      return isAr ? 'حجبت ميتا رسالة التسويق هذه للحفاظ على تفاعل العملاء.' : 'Meta held this marketing message back to keep customers engaged.';
    case 131050:
      return isAr ? 'أوقف العميل رسائل التسويق.' : 'The customer stopped marketing messages.';
    default:
      // A code with no words of ours: Meta's own sentence when it gave one, else that Meta refused it (W5: no codes).
      return error.details ?? error.title ?? (isAr ? 'رفضت ميتا إرسال الرسالة.' : 'Meta refused to send the message.');
  }
}
