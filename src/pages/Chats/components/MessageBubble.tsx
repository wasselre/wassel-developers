import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FileText, Image as ImageIcon, Mic, Video, MapPin, Sticker, Download, Loader2, AlertCircle, MessageSquare, ListChecks, User, RotateCcw, Building2, BookmarkPlus, Check, LayoutGrid } from 'lucide-react';
import AckIndicator from './AckIndicator';
import LinkEngagementChip from './LinkEngagementChip';
import { initialMediaState, loadMedia, type MediaState } from '@/lib/chat/mediaBlobs';
import { deviceIdString } from '@/lib/haberchat/normalize';
import { useAppStore } from '@/stores/appStore';
import type { ChatMessage, TrackedLinkEngagement } from '@/types';

/**
 * One message bubble. Outbound on the right (copper), inbound on the left
 * (warm sand). Alignment is keyed off `flow`, not document direction — an
 * Arabic message from "you" still appears on the right in RTL mode.
 *
 * Renders inline media via an authenticated blob fetch (see
 * useMediaBlob). Download URLs never leave the server; <img src> would
 * bypass the auth header and can't access the Haberchat token anyway.
 * Documents download only when tapped (see DocumentChip).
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

  // WhatsApp system events (privacy notices, call logs, E2E notices, deleted
  // messages…) aren't conversational messages — Haberchat delivers them
  // without a text body. Render a centered, muted notice instead of an empty
  // left/right bubble that would otherwise show a bare `[kind]` placeholder.
  const notice = systemNoticeText(message, isAr);
  if (notice) {
    return (
      <div className="flex justify-center w-full">
        <span
          dir={isAr ? 'rtl' : 'ltr'}
          className="max-w-[85%] text-center text-[11px] text-charcoal/55 bg-charcoal/5 rounded-full px-3 py-1"
        >
          {notice}
        </span>
      </div>
    );
  }

  return (
    <div className={`flex ${isOut ? 'justify-end' : 'justify-start'} w-full`}>
      {/* Column wrapper so any reaction badge hangs off the bubble's bottom
          edge on the same side, instead of becoming its own bubble. */}
      <div className={`flex flex-col max-w-[75%] sm:max-w-[65%] ${isOut ? 'items-end' : 'items-start'}`}>
      <div
        dir={isAr ? 'rtl' : 'ltr'}
        className={`max-w-full rounded-2xl px-3.5 py-2 shadow-xs ${
          isOut
            ? 'bg-copper/10 text-charcoal rounded-br-md'
            : 'bg-sand/20 text-charcoal rounded-bl-md'
        } ${failed ? 'border border-red-300' : ''}`}
      >
        {senderLabel && (
          <div className="mb-0.5 text-[11px] font-semibold text-copper" dir="auto">{senderLabel}</div>
        )}

        {message.quoted && (
          <div className="mb-1.5 pl-2 border-s-2 border-copper/40 text-xs text-charcoal/60">
            <div className="font-medium opacity-80">
              {isAr ? 'ردًّا على:' : 'Replying to:'}
            </div>
            <div className="truncate">
              {message.quoted.body ?? `[${message.quoted.kind}]`}
            </div>
          </div>
        )}

        <MessageBody message={message} isAr={isAr} />

        {projectActions && <ProjectActionStrip actions={projectActions} isAr={isAr} />}

        {linkEngagement !== undefined && <LinkEngagementChip engagement={linkEngagement} isAr={isAr} />}

        {/* A failed send is stated in words, not just a tick colour, and stays
            one click from going out again. The text is never discarded — the
            bubble IS the copy of it. */}
        {failed && (
          <div className="mt-1.5 flex items-center gap-2 border-t border-red-200 pt-1.5 text-[11px] text-red-700">
            <span className="font-medium">{isAr ? 'لم تُرسل' : 'Not sent'}</span>
            {message.send_error && <span>{sendErrorText(message.send_error, isAr)}</span>}
            {onRetry && (
              <button
                onClick={onRetry}
                className="inline-flex items-center gap-1 rounded-lg border border-red-300 px-1.5 py-0.5 font-medium transition-colors hover:bg-red-50"
                type="button"
              >
                <RotateCcw size={11} />
                {isAr ? 'إعادة المحاولة' : 'Retry'}
              </button>
            )}
          </div>
        )}

        <div className="flex items-center gap-1.5 mt-1 text-[10px] text-charcoal/50 justify-end">
          <span>{formatTime(message.date, isAr)}</span>
          <AckIndicator message={message} />
        </div>
      </div>
      {reactions && reactions.length > 0 && (
        <ReactionBadge reactions={reactions} isAr={isAr} />
      )}
      </div>
    </div>
  );
}

/**
 * WhatsApp-style reaction pill hanging off the bubble's bottom edge. Identical
 * emojis are aggregated with a count (several people can send the same one).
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
      className="-mt-1.5 flex items-center gap-1 rounded-full bg-white border border-sand/60 shadow-xs px-1.5 py-0.5"
    >
      {[...counts.entries()].map(([emoji, n]) => (
        <span key={emoji} className="text-[13px] leading-none">
          {emoji}
          {n > 1 && <span className="ms-0.5 text-[10px] align-middle text-charcoal/60">{n}</span>}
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
 * disabled with a hint otherwise (per operator choice, 2026-09-27).
 */
function ProjectActionStrip({ actions, isAr }: { actions: MessageProjectActions; isAr: boolean }) {
  const noClientHint = isAr ? 'اربط عميلاً بالمحادثة أولاً' : 'Link a client to this chat first';
  const btn =
    'inline-flex items-center gap-1 rounded-lg border px-2.5 py-2 md:px-2 md:py-1 text-[11px] font-semibold transition-colors disabled:opacity-45 disabled:cursor-not-allowed';
  return (
    <div className="mt-2 flex flex-wrap gap-1.5 border-t border-copper/15 pt-2">
      <button
        type="button"
        onClick={actions.onDetails}
        className={`${btn} border-copper/30 text-copper hover:bg-copper/10`}
      >
        <Building2 size={12} />
        {isAr ? 'تفاصيل المشروع' : 'Project details'}
      </button>
      <button
        type="button"
        onClick={actions.onAddOption}
        disabled={!actions.clientLinked || actions.saved || actions.saving}
        title={!actions.clientLinked ? noClientHint : undefined}
        className={`${btn} ${
          actions.saved
            ? 'border-emerald-300 text-emerald-700 bg-emerald-50'
            : 'border-copper/30 text-copper hover:bg-copper/10'
        }`}
      >
        {actions.saving ? <Loader2 size={12} className="animate-spin" /> : actions.saved ? <Check size={12} /> : <BookmarkPlus size={12} />}
        {actions.saved
          ? (isAr ? 'ضمن خيارات العميل' : 'In client options')
          : (isAr ? 'إضافة لخيارات العميل' : 'Add to client options')}
      </button>
      <button
        type="button"
        onClick={actions.onUnits}
        disabled={!actions.clientLinked}
        title={!actions.clientLinked ? noClientHint : undefined}
        className={`${btn} border-copper/30 text-copper hover:bg-copper/10`}
      >
        <LayoutGrid size={12} />
        {isAr ? 'الوحدات' : 'Units'}
      </button>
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
    return (
      <p className="text-sm leading-relaxed whitespace-pre-wrap wrap-break-word">
        {message.body}
      </p>
    );
  }

  // No body, no media — non-text kinds without an attachment (location,
  // sticker, system event, etc.). Show a generic icon chip.
  const kind = message.kind;
  const { Icon, labelAr, labelEn } = iconFor(kind);
  return (
    <div className="flex items-center gap-2 text-charcoal/70">
      <div className="w-9 h-9 rounded-lg bg-charcoal/5 flex items-center justify-center">
        <Icon size={18} />
      </div>
      <div className="min-w-0">
        <div className="text-sm font-medium">{isAr ? labelAr : labelEn}</div>
      </div>
    </div>
  );
}

// ─── Media renderer ─────────────────────────────────────────────────

function MediaRenderer({ message, isAr }: { message: ChatMessage; isAr: boolean }) {
  // Message media lives in Haberchat's DEVICE-scoped namespace (separate
  // from the ACCOUNT-scoped /v1/files/ where our template pre-uploads
  // go). Haberchat even re-ids the file during send (e.g. transcoding
  // audio/ogg → audio/mp3) and the new id is only resolvable with the
  // deviceId. Pull the device_id from the parent chat record.
  const deviceId = useAppStore((s) => {
    const chatsModel = s.models.find((m) => m.name === 'chats');
    if (!chatsModel) return undefined;
    const rec = (s.records[chatsModel.id] ?? []).find((r) =>
      ((r.data as Record<string, unknown>).wid as string | undefined) === message.chat_wid,
    );
    // deviceIdString: legacy webhook-created records can carry the whole
    // device object here — a raw cast broke the media URL.
    return rec ? deviceIdString((rec.data as Record<string, unknown>).device_id) ?? undefined : undefined;
  });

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

  // Image
  if (isImage) {
    return (
      <div className="-mx-1">
        {status === 'loading' && <MediaLoadingSkeleton />}
        {status === 'error' && <MediaErrorRow message={error} isAr={isAr} />}
        {status === 'unavailable' && <MediaUnavailableRow isAr={isAr} />}
        {status === 'ready' && url && (
          <a href={url} target="_blank" rel="noreferrer">
            <img
              src={url}
              alt={caption ?? ''}
              className="rounded-xl max-w-full max-h-80 object-cover"
              loading="lazy"
            />
          </a>
        )}
        {caption && (
          <p className="text-sm mt-1.5 whitespace-pre-wrap wrap-break-word">{caption}</p>
        )}
      </div>
    );
  }

  // Video
  if (isVideo) {
    return (
      <div className="-mx-1">
        {status === 'loading' && <MediaLoadingSkeleton />}
        {status === 'error' && <MediaErrorRow message={error} isAr={isAr} />}
        {status === 'unavailable' && <MediaUnavailableRow isAr={isAr} />}
        {status === 'ready' && url && (
          <video src={url} controls className="rounded-xl max-w-full max-h-80 bg-black" />
        )}
        {caption && (
          <p className="text-sm mt-1.5 whitespace-pre-wrap wrap-break-word">{caption}</p>
        )}
      </div>
    );
  }

  // Audio — compact inline player + voice-note transcription (fal wizper).
  if (isAudio) {
    return (
      <div>
        {status === 'loading' && <MediaLoadingSkeleton compact />}
        {status === 'error' && <MediaErrorRow message={error} isAr={isAr} />}
        {status === 'unavailable' && <MediaUnavailableRow isAr={isAr} />}
        {status === 'ready' && url && (
          // Definite width, NOT w-full: the bubble sizes to its content, so a
          // percentage width on the only child is circular and collapsed the
          // player to ~27px (voice notes looked broken though the audio itself
          // decoded fine — readyState 4, real duration). Reported live 2026-07-19.
          <audio src={url} controls className="w-[260px] max-w-full" />
        )}
        <AudioTranscript message={message} isAr={isAr} />
        {caption && (
          <p className="text-sm mt-1.5 whitespace-pre-wrap wrap-break-word">{caption}</p>
        )}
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
      <div className="w-10 h-10 rounded-lg bg-white flex items-center justify-center shrink-0">
        {status === 'loading'
          ? <Loader2 size={18} className="animate-spin text-charcoal/60" />
          : status === 'error'
            ? <AlertCircle size={18} className="text-red-500" />
            : <FileText size={18} className="text-charcoal/70" />}
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-sm font-medium truncate" dir="auto">{name.label}</div>
        <div className="text-[10px] text-charcoal/50">
          {formatFileSize(message.media_size, isAr)}
          {status === 'error' && <span className="ms-1 text-red-600">· {error}</span>}
          {status === 'unavailable' && <span className="ms-1">· {isAr ? 'لم يعد الملف محفوظًا على واتساب' : 'No longer stored on WhatsApp'}</span>}
        </div>
      </div>
      {status !== 'loading' && status !== 'unavailable' && <Download size={14} className="text-charcoal/40 shrink-0" />}
    </>
  );
  const chipClass = 'flex w-full items-center gap-2.5 rounded-xl bg-charcoal/5 px-3 py-2 text-start transition-colors';

  return (
    <div>
      {status === 'ready' && url ? (
        // Always `download`, never a new tab: the first click is ours, made
        // when the bytes arrive, maybe seconds after the tap, and browsers
        // block a late new tab but let a download through.
        <a
          ref={link}
          href={url}
          download={name.saveAs}
          target="_blank"
          rel="noreferrer"
          className={`${chipClass} hover:bg-charcoal/10`}
        >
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
          className={`${chipClass} cursor-pointer enabled:hover:bg-charcoal/10 disabled:cursor-default ${
            status === 'unavailable' ? 'opacity-70' : ''
          }`}
        >
          {chip}
        </button>
      )}
      {caption && (
        <p className="text-sm mt-1.5 whitespace-pre-wrap wrap-break-word">{caption}</p>
      )}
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
      <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-charcoal/50">
        <Loader2 size={12} className="animate-spin" />
        <span>{isAr ? 'جارٍ تحويل الرسالة الصوتية إلى نص…' : 'Transcribing voice note…'}</span>
      </div>
    );
  }

  if (status === 'done' && text) {
    // Follow the DETECTED language of the speech, not the UI language — a rep on
    // an English UI still reads an Arabic voice note right-to-left.
    const dir = message.transcript_lang === 'en' ? 'ltr' : message.transcript_lang === 'ar' ? 'rtl' : (isAr ? 'rtl' : 'ltr');
    return (
      <div className="mt-1.5 rounded-lg bg-charcoal/4 border-s-2 border-copper/40 px-2.5 py-1.5">
        <div className="flex items-center gap-1 text-[10px] font-medium text-charcoal/45 mb-0.5">
          <Mic size={10} />
          <span>{isAr ? 'النص' : 'Transcript'}</span>
        </div>
        <p dir={dir} className="text-[13px] leading-relaxed text-charcoal/80 whitespace-pre-wrap wrap-break-word">
          {text}
        </p>
      </div>
    );
  }

  // Not a failure: the company's plan does not include transcription (AI-22 r1).
  if (status === 'not_offered') {
    return (
      <div className="mt-1.5 text-[11px] text-charcoal/40">
        {isAr ? 'تحويل الصوت إلى نص ليس ضمن باقتك' : 'Not in your plan'}
      </div>
    );
  }

  if (status === 'failed') {
    return (
      <div className="mt-1.5 text-[11px] text-charcoal/40">
        {isAr ? 'تعذّر تحويل الصوت إلى نص' : 'Could not transcribe audio'}
      </div>
    );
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

function MediaLoadingSkeleton({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={`rounded-xl bg-charcoal/5 flex items-center justify-center ${
        compact ? 'h-10 w-40' : 'h-40 w-full min-w-[240px]'
      }`}
    >
      <Loader2 size={20} className="animate-spin text-charcoal/40" />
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
    <div className="rounded-xl bg-charcoal/5 border border-sand/50 px-3 py-2 text-xs text-charcoal/60 flex items-center gap-2">
      <FileText size={14} />
      <div className="flex-1">
        <div className="font-medium">
          {isAr ? 'مرفق قديم غير متاح' : 'Older attachment unavailable'}
        </div>
        <div className="text-[11px] text-charcoal/45 mt-0.5">
          {isAr
            ? 'لم يعد الملف محفوظًا على واتساب'
            : 'The file is no longer stored on WhatsApp'}
        </div>
      </div>
    </div>
  );
}

function MediaErrorRow({ message, isAr }: { message: string | null; isAr: boolean }) {
  return (
    <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700 flex items-center gap-2">
      <AlertCircle size={14} />
      <div className="flex-1">
        <div className="font-medium">{isAr ? 'تعذّر تحميل الملف' : 'Could not load file'}</div>
        {message && <div className="text-[11px] text-red-600/80 mt-0.5 truncate">{message}</div>}
      </div>
    </div>
  );
}

function iconFor(kind: string): { Icon: typeof FileText; labelAr: string; labelEn: string } {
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

function systemNoticeText(message: ChatMessage, isAr: boolean): string | null {
  if (!SYSTEM_KINDS.has(message.kind)) return null;
  // If a system message unexpectedly carries a real body, prefer showing it.
  if (message.body && message.body.trim()) return message.body;

  const sub = (message.subtype ?? '').toLowerCase();

  if (message.kind === 'call_log') {
    const video = sub.includes('video');
    if (isAr) return video ? '📹 مكالمة فيديو' : '📞 مكالمة صوتية';
    return video ? '📹 Video call' : '📞 Voice call';
  }

  // Business "another company manages this chat" privacy notices.
  if (sub.startsWith('biz_privacy_mode')) {
    return isAr
      ? '🔒 يعمل هذا النشاط التجاري مع شركة أخرى لإدارة هذه المحادثة.'
      : '🔒 This business works with another company to manage this chat.';
  }

  if (message.kind === 'e2e_notification' || sub.includes('e2e') || sub.includes('encrypt')) {
    return isAr
      ? '🔒 الرسائل مشفّرة تمامًا من طرف إلى طرف.'
      : '🔒 Messages are end-to-end encrypted.';
  }

  if (message.kind === 'revoked') {
    return isAr ? '🚫 تم حذف هذه الرسالة' : '🚫 This message was deleted';
  }

  // Generic WhatsApp system notification (unknown subtype).
  return isAr ? 'إشعار من واتساب' : 'WhatsApp notification';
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

function formatFileSize(bytes: number | null, isAr: boolean): string {
  if (bytes == null) return '';
  if (bytes < 1024) return `${bytes} ${isAr ? 'ب' : 'B'}`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} ${isAr ? 'ك.ب' : 'KB'}`;
  return `${(bytes / 1024 / 1024).toFixed(1)} ${isAr ? 'م.ب' : 'MB'}`;
}

function formatTime(iso: string, isAr: boolean): string {
  try {
    const d = new Date(iso);
    return new Intl.DateTimeFormat(isAr ? 'ar-SA' : 'en-US', {
      hour: 'numeric',
      minute: '2-digit',
    }).format(d);
  } catch {
    return '';
  }
}

/** Meta's reason for refusing a message on an official line, in the person's words. */
function sendErrorText(error: NonNullable<ChatMessage['send_error']>, isAr: boolean): string {
  switch (error.code) {
    case 131047:
      return isAr ? 'مضى أكثر من ٢٤ ساعة على آخر رسالة من العميل؛ أرسل قالباً معتمداً.' : 'More than 24 hours since the customer wrote; send an approved template.';
    case 131026:
      return isAr ? 'تعذر توصيل الرسالة لهذا الرقم.' : 'WhatsApp could not deliver to this number.';
    case 131049:
      return isAr ? 'حجبت ميتا رسالة التسويق هذه للحفاظ على تفاعل العملاء.' : 'Meta held this marketing message back to keep customers engaged.';
    case 131050:
      return isAr ? 'أوقف العميل رسائل التسويق.' : 'The customer stopped marketing messages.';
    default:
      return error.details ?? error.title ?? (error.code !== null ? `Meta ${error.code}` : '');
  }
}
