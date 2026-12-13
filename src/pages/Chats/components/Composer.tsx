import { whatsappReadiness } from '@/lib/whatsappReadiness';
import { useState, useRef, useEffect, useMemo, useCallback, type KeyboardEvent } from 'react';
import { Send, Paperclip, X, Image as ImageIcon, FileText, Video, Mic, MessageSquare, Clock, Play, ChevronLeft, ChevronRight } from 'lucide-react';
import { v4 as uuid } from 'uuid';
import { useAppStore } from '@/stores/appStore';
import { uploadLocalFile, listScheduledMessages, cancelScheduledMessage } from '@/lib/haberchat/client';
import {
  loadDraftText, saveDraftText,
  loadDraftTemplateMeta, saveDraftTemplateMeta,
  loadDraftFiles, saveDraftFiles, clearDraft, openDraft, type ChatDraft } from '../lib/drafts';
import { sendProjectImageMessages } from '@/lib/projectMessageImages';
import { holdSendLane, waitForSendLane } from '@/lib/chat/sendLane';
import { mintTrackedLink } from '@/lib/trackedLinks/client';
import { serviceOn } from '@/lib/services';
import { replaceLinksInMessage } from '@/lib/trackedLinks/text';
import TemplatePickerModal from './TemplatePickerModal';
import SchedulePopover, { formatScheduleTime } from './SchedulePopover';
import type { ResolvedConversationIdentity } from '../lib/conversationIdentity';
import type { ChatMessage, ScheduledChatMessage } from '@/types';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { fileSize } from './chatFormat';
import FileName from './FileName';
import { failureWords } from './failureWords';
import './chats.css';

type NoticeTone = 'success' | 'error' | 'info';
interface Notice { id: number; text: string; tone: NoticeTone }

/**
 * Results of the composer's own actions are said in a line inside the composer, not a message over the screen: on a
 * phone a toast covers the composer itself (wave 2 rule 6). A result that lands after the person left the chat
 * (a background send) still reaches them through the app's message instead.
 */
function useComposerNotice() {
  const addToast = useAppStore((s) => s.addToast);
  const [notice, setNotice] = useState<Notice | null>(null);
  const mounted = useRef(true);
  const next = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const notify = useCallback((text: string, tone: NoticeTone) => {
    if (mounted.current) setNotice({ id: ++next.current, text, tone });
    else addToast(text, tone);
  }, [addToast]);
  return { notice, notify, clear: () => setNotice(null) };
}

function NoticeLine({ notice, isAr, onClose }: { notice: Notice | null; isAr: boolean; onClose: () => void }) {
  // The line is always there for screen readers (role=status announces each new text).
  return (
    <div className="chats-composer__notice-slot" role="status" aria-live="polite">
      {notice && notice.tone !== 'error' && (
        <p key={notice.id} className={`chats-composer__notice chats-composer__notice--${notice.tone}`}>
          <span className="chats-composer__notice-text"><Num>{notice.text}</Num></span>
          <IconButton label={isAr ? 'إخفاء' : 'Dismiss'} icon={<X />} onClick={onClose} />
        </p>
      )}
    </div>
  );
}

/**
 * Composer — textarea + attach + templates + send. Supports two kinds
 * of attachments:
 *   • Local file (from the paperclip / file picker). Uploaded on Send.
 *   • Pre-uploaded (from a template). Already has a Haberchat fileId,
 *     no re-upload at send time.
 * Both are mutually exclusive (picking from one path clears the other).
 *
 * TWO invariants this component exists to uphold (2026-08-18):
 *
 * 1. **Sending NEVER blocks typing.** Every send is dispatched into the
 *    BACKGROUND; the textarea stays enabled and focused so message N can be
 *    typed while N-1 is still in flight. Progress is per-message — each send
 *    gets its own optimistic bubble in the thread with its own
 *    pending / sent / failed state (and a Retry button when it fails) — not a
 *    single global "sending" flag that greys the whole composer out.
 * 2. **It only exists once the conversation identity is RESOLVED.** It takes a
 *    `ResolvedConversationIdentity` by value, so the record id, chat wid,
 *    recipient phone and send-from device are all known and all belong to the
 *    conversation on screen. Each dispatch CAPTURES that identity, so a
 *    resolution (or a chat switch) landing later can never re-target a send
 *    that is already on its way.
 *
 * Design standard: the send button is the conversation's one main button (P1.2) and stays live while earlier sends
 * travel (its busy state is per message, in the thread); attach, templates and schedule are icon buttons with names
 * (B5.2); the box has a label (P7.7); results are said inline (useComposerNotice); a failure that never reached the
 * thread is a red banner with «استعادة» in plain words (P5.3, W4).
 */

type LocalAttachment = { kind: 'local'; file: File };
type TemplateAttachment = {
  kind: 'template';
  fileId: string;
  mime: string | null;
  size: number | null;
  filename: string | null;
  mediaKind: string | null;
};
type Attachment = LocalAttachment | TemplateAttachment;

/** Exactly what one Send click composed. Captured up-front so clearing the
 *  box cannot race the background dispatch. */
interface SendSnapshot {
  body: string;
  files: File[];
  tmpl: TemplateAttachment | null;
  projectImages: string[];
  /** all_projects id for a project message — carried onto the sent text bubble. */
  projectId: string | null;
}

/** One composed-but-unsent message parked for one-click restore. Only ever
 *  populated by failures that produce NO thread bubble (an attachment upload
 *  that never reached the send, or a rejected scheduled send) — everything
 *  that reaches the thread is recovered from its own failed bubble instead. */
interface UnsentDraft {
  id: string;
  text: string;
  files: File[];
  templateAtt: TemplateAttachment | null;
  projectImageFileIds: string[];
  projectId: string | null;
  error: string;
}

export default function Composer({ identity, draft }: { identity: ResolvedConversationIdentity; draft: ChatDraft }) {
  const chatWid = identity.chatWid;
  // Settled when the box opens: a second line that appears meanwhile does not move what is being typed.
  const [{ key: draftKey, movedFiles }] = useState(() => openDraft(draft));
  const isAr = useAppStore((s) => s.language === 'ar');
  const sendChatMessage = useAppStore((s) => s.sendChatMessage);
  const { notice, notify: addToast, clear: clearNotice } = useComposerNotice();

  // Draft restore is SYNCHRONOUS for text (lazy initial state) so a saved draft
  // paints on first render — no flash of an empty box before it appears.
  const [text, setText] = useState(() => loadDraftText(draftKey));
  // A template attachment (single, pre-uploaded) and locally-picked FILES
  // (0..N) are mutually exclusive — picking one path clears the other.
  const [templateAtt, setTemplateAtt] = useState<TemplateAttachment | null>(() => {
    const meta = loadDraftTemplateMeta(draftKey);
    return meta ? { kind: 'template', ...meta } : null;
  });
  const [localFiles, setLocalFiles] = useState<File[]>([]);
  // Templates can carry images that ride along as their own image messages
  // after the text/single-media send: a project template's gallery (CRM file
  // ids) or a listing template's cleaned photos (public URLs). Set when such
  // a template is picked; cleared on send or when a local file replaces it.
  const [projectImageFileIds, setProjectImageFileIds] = useState<string[]>([]);
  // all_projects id when a PROJECT template is picked — carried onto the sent
  // text bubble so the thread shows its action buttons. Cleared on send/reset.
  const [projectId, setProjectId] = useState<string | null>(null);
  // Composed messages that failed BEFORE reaching the thread. Never dropped —
  // the rep restores them into the box with one click.
  const [unsentDrafts, setUnsentDrafts] = useState<UnsentDraft[]>([]);
  const [showPicker, setShowPicker] = useState(false);
  const [showSchedule, setShowSchedule] = useState(false);
  // Bumped after schedule/cancel so the scheduled strip re-fetches.
  const [scheduledRefreshKey, setScheduledRefreshKey] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Recipient phone + send-from device come from the RESOLVED identity — the
  // same value the send is bound to. (This used to be a third, open-coded copy
  // of the store's device-resolution chain; copies drift, and a copy that
  // disagreed with the store is how the composer stayed usable for a
  // conversation the send path then refused.)
  const chatPhone = identity.phone;
  const deviceId = identity.deviceId;

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return undefined;
    const row = el.parentElement;
    const fit = () => {
      // The row keeps its height while the box is measured: a moment's collapse would move the thread above it off its
      // newest message.
      if (row) row.style.minHeight = `${row.offsetHeight}px`;
      el.style.height = 'auto';
      const maxHeight = 6 * 24;
      el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`;
      if (row) row.style.minHeight = '';
    };
    fit();
    // The same words take more or fewer lines when the box's width changes (a tablet turned, the side menu folded).
    if (typeof ResizeObserver === 'undefined') return undefined;
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [text]);

  // ─── Draft persistence ────────────────────────────────────────────
  // Switching conversations: swap in that chat's draft. (The initial state
  // above covers first mount; this covers navigating between chats without a
  // remount.) `chatWid` is intentionally the only dependency — reacting to
  // text/attachment here would clobber what the user is typing.
  useEffect(() => {
    setText(loadDraftText(draftKey));
    const meta = loadDraftTemplateMeta(draftKey);
    setTemplateAtt(meta ? { kind: 'template', ...meta } : null);
    setLocalFiles([]);
    let cancelled = false;
    // Locally-picked files live in IndexedDB (async). Only apply them if no
    // template attachment claimed the slot and we're still on this chat.
    void movedFiles.then(() => loadDraftFiles(draftKey)).then((files) => {
      if (cancelled || files.length === 0 || meta) return;
      setLocalFiles(files);
    });
    return () => { cancelled = true; };
  }, [draftKey, movedFiles]);

  // Persist the text as it's typed (debounced — one write per pause, not per
  // keystroke).
  useEffect(() => {
    const t = setTimeout(() => saveDraftText(draftKey, text), 300);
    return () => clearTimeout(t);
  }, [draftKey, text]);

  // Persist attachments whenever they change. A template attachment is just a
  // reference in appLocalStorage; local files go to IndexedDB.
  useEffect(() => {
    if (templateAtt) {
      const { kind: _k, ...meta } = templateAtt;
      saveDraftTemplateMeta(draftKey, meta);
    } else {
      saveDraftTemplateMeta(draftKey, null);
    }
  }, [draftKey, templateAtt]);

  useEffect(() => {
    void saveDraftFiles(draftKey, localFiles);
  }, [draftKey, localFiles]);

  // NOTE: deliberately NOT gated on an in-flight send. Sending message N-1
  // must never stop the rep from composing and sending message N.
  const canSend = whatsappReadiness.sendingEnabled &&
    (text.trim().length > 0 || localFiles.length > 0 || templateAtt !== null || projectImageFileIds.length > 0);

  const kindForLocalFile = (file: File): ChatMessage['kind'] => {
    if (file.type.startsWith('image/')) return 'image';
    if (file.type.startsWith('video/')) return 'video';
    if (file.type.startsWith('audio/')) return 'audio';
    return 'document';
  };

  /**
   * Send now (no arg) or schedule (future ISO datetime). Scheduled sends
   * go to Haberchat's delivery queue — no thread bubble until delivery.
   *
   * SYNCHRONOUS by design: it snapshots what was composed, clears the box and
   * hands the work to `dispatchSend` in the BACKGROUND. It never awaits, so
   * the rep can start typing the next message the instant they hit Send.
   */
  const doSend = (deliverAt?: string) => {
    if (!canSend || (deliverAt && !whatsappReadiness.scheduledSendingEnabled)) return;
    // Capture the conversation identity for THIS send. An identity that
    // re-resolves later — or a switch to a different chat — can never
    // re-target work that is already on its way.
    const sendIdentity = identity;
    const snapshot = {
      body: text.trim(),
      files: localFiles,
      tmpl: templateAtt,
      projectImages: projectImageFileIds,
      projectId,
    };
    setShowSchedule(false);
    setText('');
    setLocalFiles([]);
    setTemplateAtt(null);
    setProjectImageFileIds([]);
    setProjectId(null);
    // The message is on its way — drop the stored draft so it can't come back
    // on the next visit. (The state resets above race the persistence effects,
    // so clear the stores explicitly rather than relying on them.)
    void clearDraft(draftKey);
    if (fileInputRef.current) fileInputRef.current.value = '';
    textareaRef.current?.focus();
    void dispatchSend(sendIdentity, snapshot, deliverAt);
  };

  /** Park a composed-but-unsent message so nothing the rep typed is lost. */
  const parkUnsent = (snapshot: SendSnapshot, error: string) => {
    setUnsentDrafts((prev) => [
      ...prev,
      {
        id: uuid(),
        text: snapshot.body,
        files: snapshot.files,
        templateAtt: snapshot.tmpl,
        projectImageFileIds: snapshot.projectImages,
        projectId: snapshot.projectId,
        error,
      },
    ]);
  };

  /** Put a parked message back in the box. Appends below anything already
   *  typed rather than replacing it — neither text is ever discarded. */
  const restoreUnsent = (draft: UnsentDraft) => {
    setUnsentDrafts((prev) => prev.filter((d) => d.id !== draft.id));
    setText((cur) => (cur.trim() ? `${draft.text}\n${cur}` : draft.text));
    if (draft.files.length > 0) {
      setLocalFiles((prev) => [...prev, ...draft.files]);
      setTemplateAtt(null);
    } else if (draft.templateAtt) {
      setTemplateAtt(draft.templateAtt);
    }
    if (draft.projectImageFileIds.length > 0) setProjectImageFileIds(draft.projectImageFileIds);
    if (draft.projectId) setProjectId(draft.projectId);
    textareaRef.current?.focus();
  };

  /**
   * The actual send, run in the background. Every message that reaches the
   * store gets its OWN optimistic bubble (pending → sent / failed + Retry), so
   * this never needs a global busy flag — and a failure that never produced a
   * bubble is parked for restore instead of being swallowed.
   */
  const dispatchSend = async (
    sendIdentity: ResolvedConversationIdentity,
    snapshot: SendSnapshot,
    deliverAt?: string,
  ) => {
    const wid = sendIdentity.chatWid;
    // This chat's line, for the whole message and every file with it. Only where no line of ours could be read is the
    // shared rule asked instead (lib/chat/sendLine).
    const line = useAppStore.getState().waDevices.some((d) => d.device_id === sendIdentity.deviceId && d.is_active) ? sendIdentity.deviceId : undefined;
    const { body, files, tmpl, projectImages, projectId: snapProjectId } = snapshot;
    // Did the primary message reach the thread as an optimistic bubble? If it
    // did, a failure is already visible there (red bubble + Retry) and parking
    // a second copy in the composer would just duplicate it. If it did NOT —
    // an attachment upload that never got that far, or a scheduled send the
    // queue rejected — the composed message exists nowhere else, so it must be
    // parked. This is the whole "never silently drop the typed text" contract.
    let reachedThread = false;
    try {
      if (files.length > 0) {
        // Multiple files: the FIRST carries the text as its caption (like a
        // WhatsApp album caption); it's awaited so recipient/device errors
        // surface in place. The REST fan out in the BACKGROUND — each
        // uploaded then sent, in order.
        const first = files[0]!;
        const up0 = await uploadLocalFile(first);
        reachedThread = !deliverAt;
        await sendChatMessage(wid, {
          body: body || undefined,
          mediaFileId: up0.fileId,
          // The upload is stored as `<uuid>.<ext>`: the file's own name goes
          // with it, so the client's WhatsApp shows the name the rep's file had.
          mediaFileName: up0.filename ?? first.name,
          mediaCaption: body || undefined,
          kind: kindForLocalFile(first),
          mediaMime: up0.mime ?? first.type,
          mediaSize: up0.size ?? first.size,
          deliverAt,
          deviceId: line,
        });
        const rest = files.slice(1);
        if (rest.length > 0) {
          void (async () => {
            // Send-now fan-out HOLDS the conversation's send lane for the whole
            // loop, so a PDF sent from the units list meanwhile queues behind
            // the last attachment instead of landing between two of them. The
            // loop's own sends bypass the lane (they ARE the holder).
            const fanOut = async () => {
              for (let i = 0; i < rest.length; i++) {
                const f = rest[i]!;
                try {
                  const up = await uploadLocalFile(f);
                  // Immediate sends go out now (order preserved by sequential
                  // await); scheduled sends stagger +10s each so the queue keeps
                  // order (queue order within the same second isn't guaranteed).
                  const at = deliverAt
                    ? new Date(new Date(deliverAt).getTime() + (i + 1) * 10_000).toISOString()
                    : undefined;
                  await sendChatMessage(wid, {
                    mediaFileId: up.fileId,
                    mediaFileName: up.filename ?? f.name,
                    kind: kindForLocalFile(f),
                    mediaMime: up.mime ?? f.type,
                    mediaSize: up.size ?? f.size,
                    deliverAt: at,
                    laneBypass: !deliverAt,
                    deviceId: line,
                  });
                } catch (e) {
                  addToast(
                    isAr ? `تعذّر إرسال ${f.name}` : `Failed to send ${f.name}`,
                    'error',
                  );
                  console.error('[composer] fan-out send failed:', e);
                }
              }
            };
            if (deliverAt) {
              await fanOut();
            } else {
              await waitForSendLane(wid);
              const work = fanOut();
              holdSendLane(
                wid,
                isAr ? `إرسال ${rest.length} ملفات` : `Sending ${rest.length} file(s)`,
                work,
                { estimatedMs: rest.length * 10_000 },
              );
              await work;
            }
            if (deliverAt) setScheduledRefreshKey((k) => k + 1);
          })();
          addToast(
            isAr
              ? `تُرسل ${rest.length} ملفات إضافية في الخلفية`
              : `Sending ${rest.length} more file(s) in the background`,
            'info',
          );
        }
      } else if (tmpl) {
        // Reuse the template's pre-uploaded file — no upload needed.
        const kind = (tmpl.mediaKind as ChatMessage['kind']) || 'document';
        reachedThread = !deliverAt;
        await sendChatMessage(wid, {
          body: body || undefined,
          mediaFileId: tmpl.fileId,
          mediaFileName: tmpl.filename ?? undefined,
          mediaCaption: body || undefined,
          kind,
          mediaMime: tmpl.mime,
          mediaSize: tmpl.size,
          deliverAt,
          deviceId: line,
          projectId: snapProjectId ?? undefined,
        });
      } else if (body) {
        reachedThread = !deliverAt;
        await sendChatMessage(wid, { body, deliverAt, projectId: snapProjectId ?? undefined, deviceId: line });
      }
      // Project gallery rides along as its own image messages after the text.
      // Scheduled sends stagger each image a few seconds after the text so
      // the queue delivers them in order. NOT awaited — the fan-out is ONE
      // keepalive request to /api/whatsapp/send-media-batch, so the server
      // completes the sends even if the tab refreshes (failures toast from
      // inside the lib). Immediate sends surface progress as bubbles landing
      // in the thread; scheduled ones re-sync the strip when it completes.
      if (projectImages.length > 0) {
        void sendProjectImageMessages(wid, projectImages, { deliverAt, deviceId: line }).then(() => {
          if (deliverAt) setScheduledRefreshKey((k) => k + 1);
        });
        if (!deliverAt) {
          addToast(
            isAr
              ? `تُرسل ${projectImages.length} من الوسائط في الخلفية`
              : `Sending ${projectImages.length} media message(s) in the background`,
            'info',
          );
        }
      }
      if (deliverAt) {
        addToast(
          isAr
            ? `تمت الجدولة — سترسل ${formatScheduleTime(deliverAt, true)}`
            : `Scheduled — will send ${formatScheduleTime(deliverAt, false)}`,
          'success',
        );
        setScheduledRefreshKey((k) => k + 1);
      }
    } catch (err) {
      console.error('[composer] send failed:', err);
      if (!reachedThread) {
        // The parked banner says it; no second message (P5.3).
        parkUnsent(snapshot, failureWords(err, isAr));
      }
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      doSend();
    }
  };

  const onFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    // Reset the input so re-picking the SAME file(s) fires onChange again.
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (picked.length === 0) return;
    // 100 MB — files upload straight to storage now (no Vercel body limit), so
    // real phone videos go through. WhatsApp will reject anything it considers
    // too large on its own, surfaced as a per-file send error.
    const MAX = 100 * 1024 * 1024;
    const ok = picked.filter((f) => f.size <= MAX);
    const tooBig = picked.length - ok.length;
    if (tooBig > 0) {
      addToast(
        isAr ? `تم تجاهل ${tooBig} ملف أكبر من 100 ميغابايت` : `${tooBig} file(s) over 100 MB were skipped`,
        'error',
      );
    }
    if (ok.length === 0) return;
    // APPEND so the user can build up a set across several picks.
    setLocalFiles((prev) => [...prev, ...ok]);
    setTemplateAtt(null);          // a local file replaces a template attachment
    setProjectImageFileIds([]);    // …and its ride-along gallery
    setProjectId(null);            // …and the project link
    textareaRef.current?.focus();
  };

  const handleTemplatePicked = (picked: {
    body: string;
    mediaFileId: string | null;
    mediaMime: string | null;
    mediaSize: number | null;
    mediaFilename: string | null;
    mediaKind: string | null;
    imageFileIds: string[];
    projectId: string | null;
  }) => {
    // Fill the textarea with the template body; user can edit before
    // sending. If the user already had text, replace — the picker is an
    // explicit action, not an append.
    setText(picked.body);
    setLocalFiles([]); // a template replaces any locally-picked files
    if (picked.mediaFileId) {
      setTemplateAtt({
        kind: 'template',
        fileId: picked.mediaFileId,
        mime: picked.mediaMime,
        size: picked.mediaSize,
        filename: picked.mediaFilename,
        mediaKind: picked.mediaKind,
      });
    } else {
      setTemplateAtt(null);
    }
    // Project gallery (if any) sends as separate image messages on Send.
    setProjectImageFileIds(serviceOn('/api/whatsapp/send-media-batch') ? picked.imageFileIds ?? [] : []);
    setProjectId(picked.projectId ?? null);
    setShowPicker(false);
    textareaRef.current?.focus();
    if (picked.projectId && serviceOn('/api/tracked-links/create')) void attachTrackedLinks(picked.projectId, picked.body, picked.imageFileIds ?? [], picked.mediaKind);
  };

  /**
   * Tracked links (operator, 2026-09-29): a project message carries THIS
   * customer's links to our pages (photos / videos / brochure / units /
   * location) and ONE cover photo instead of the gallery + brochure/video file,
   * so every open is scored. The links appear in the box before Send, so the rep
   * sees exactly what goes out. If minting fails the template sends with its
   * files as before — loudly, never silently.
   */
  const attachTrackedLinks = async (projectIdForLink: string, templateBody: string, imageIds: string[], mediaKind: string | null) => {
    const lang: 'ar' | 'en' = /[؀-ۿ]/.test(templateBody) ? 'ar' : 'en';
    try {
      const link = await mintTrackedLink({ projectId: projectIdForLink, chatWid, lang, sentVia: 'rep' });
      if (!link.block) return;
      const block = link.block;
      // Untouched template → swap its website link for the tracked links; if the
      // rep already started editing, append the links rather than rewrite.
      setText((cur) => (cur === templateBody ? replaceLinksInMessage(cur, block) : `${cur.trim()}\n\n${block}`));
      const cover = link.coverFileId ?? imageIds[0] ?? null;
      setProjectImageFileIds(cover ? [cover] : []);
      if (mediaKind && mediaKind !== 'image') setTemplateAtt(null);
    } catch (e) {
      console.error('[composer] tracked link failed — the template sends with its files:', e);
      addToast(
        isAr ? 'تعذّر إنشاء روابط التتبع — سيُرسل القالب بملفاته' : 'Could not create tracked links — the template will send with its files',
        'error',
      );
    }
  };

  return (
    <>
      {showPicker && (
        <TemplatePickerModal
          currentLanguage={isAr ? 'ar' : 'en'}
          onClose={() => setShowPicker(false)}
          onPick={handleTemplatePicked}
        />
      )}
      {showSchedule && (
        <SchedulePopover
          isAr={isAr}
          onClose={() => setShowSchedule(false)}
          onConfirm={(iso) => doSend(iso)}
        />
      )}

      {/* Mobile: edge-to-edge composer pinned at the bottom with a top hairline;
          desktop (md+): the framed, inset card as before. */}
      <div className="chats-composer" dir={isAr ? 'rtl' : 'ltr'}>
        {/* Scheduled messages waiting in the delivery queue for THIS chat. */}
        {whatsappReadiness.scheduledSendingEnabled && <ScheduledStrip
          deviceId={deviceId}
          phone={chatPhone}
          refreshKey={scheduledRefreshKey}
          isAr={isAr}
          notify={addToast}
        />}

        {!whatsappReadiness.sendingEnabled && <p className="chats-composer__off" role="status">{isAr ? 'الإرسال ينتظر ربط النظام. يمكنك كتابة مسودة؛ لن تُرسل الآن.' : 'Sending awaits the CRM connection. You can write a draft; it will not be sent now.'}</p>}
        {/* Composed messages that never reached the thread. Loud, and one
            click from being back in the box — nothing typed is ever lost. */}
        {unsentDrafts.map((draft, index) => (
          <FailureBanner
            key={draft.id}
            message={`${isAr ? 'لم تُرسل الرسالة' : 'Message not sent'}: ${draft.error}${draft.text ? ` — «${draft.text.slice(0, 80)}»` : ''}`}
            attempt={index + 1}
            retryLabel={isAr ? 'استعادة' : 'Restore'}
            closeLabel={isAr ? 'تجاهل' : 'Dismiss'}
            onRetry={() => restoreUnsent(draft)}
            onClose={() => setUnsentDrafts((prev) => prev.filter((d) => d.id !== draft.id))}
          />
        ))}
        {notice?.tone === 'error' && (
          <FailureBanner message={notice.text} attempt={notice.id} onClose={clearNotice} />
        )}
        <NoticeLine notice={notice} isAr={isAr} onClose={clearNotice} />

        {templateAtt && (
          <AttachmentChip attachment={templateAtt} isAr={isAr} onRemove={() => setTemplateAtt(null)} />
        )}
        {localFiles.length > 0 && (
          <AttachmentTray
            files={localFiles}
            isAr={isAr}
            onRemove={(i) => setLocalFiles((prev) => prev.filter((_, j) => j !== i))}
          />
        )}

        {projectImageFileIds.length > 0 && (
          <div className="chats-file chats-file--sand">
            <span className="chats-file__icon" aria-hidden="true"><ImageIcon /></span>
            <span className="chats-file__copy">
              <span className="chats-file__meta">
                <Num>{isAr
                  ? `سترسل ${projectImageFileIds.length} صورة بعد الرسالة`
                  : `${projectImageFileIds.length} image${projectImageFileIds.length === 1 ? '' : 's'} will be sent after the message`}</Num>
              </span>
            </span>
            <IconButton
              label={isAr ? 'إزالة الصور' : 'Remove images'}
              icon={<X />}
              onClick={() => { setProjectImageFileIds([]); setProjectId(null); }}
            />
          </div>
        )}

        <div className="chats-composer__row">
          {/* Attach file */}
          <IconButton label={isAr ? 'إرفاق ملف' : 'Attach file'} icon={<Paperclip />} onClick={() => fileInputRef.current?.click()} />

          {/* Templates */}
          <IconButton label={isAr ? 'قوالب الرسائل' : 'Message templates'} icon={<MessageSquare />} onClick={() => setShowPicker(true)} />

          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            aria-label={isAr ? 'إرفاق ملف' : 'Attach file'}
            tabIndex={-1}
            accept="image/*,video/*,audio/*,.pdf,.docx,.xlsx,.pptx,.zip,.txt"
            onChange={onFilePicked}
          />

          <textarea
            ref={textareaRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
            aria-label={
              localFiles.length > 0 || templateAtt
                ? (isAr ? 'تعليق على المرفق (اختياري)' : 'Caption (optional)')
                : (isAr ? 'نص الرسالة' : 'Message')
            }
            placeholder={
              localFiles.length > 0 || templateAtt
                ? (isAr ? 'أضف تعليقًا (اختياري)...' : 'Add a caption (optional)…')
                : (isAr ? 'اكتب رسالتك...' : 'Type a message…')
            }
            rows={1}
            className="chats-composer__input"
            dir="auto"
          />
          {/* Schedule — hand the composed message (incl. any gallery, which
              is staggered after the text) to the delivery queue. */}
          {whatsappReadiness.scheduledSendingEnabled && (
            <IconButton
              label={isAr ? 'جدولة الرسالة' : 'Schedule message'}
              icon={<Clock />}
              onClick={() => setShowSchedule(true)}
              disabled={!canSend}
              aria-haspopup="dialog"
            />
          )}

          {/* No busy spinner here on purpose: in-flight sends are shown
              per-message in the thread (clock → tick → red warning), and the
              button must stay live so the next message can go out at once. */}
          <Button
            tone="main"
            className="chats-composer__send"
            icon={<Send className={isAr ? 'chats-flip' : undefined} />}
            onClick={() => doSend()}
            disabled={!canSend}
            title={isAr ? 'إرسال (Enter)' : 'Send (Enter)'}
            aria-label={isAr ? 'إرسال' : 'Send'}
          >
            {isAr ? 'إرسال' : 'Send'}
          </Button>
        </div>
      </div>
    </>
  );
}

// ─── Scheduling ─────────────────────────────────────────────────────

/** Preserve text drafts even before a send-from device has been linked. */
export function OfflineChatDraft({ draft, isAr }: { draft: ChatDraft; isAr: boolean }) {
  const [{ key }] = useState(() => openDraft(draft));
  const [text, setText] = useState(() => loadDraftText(key));
  return (
    <div className="chats-composer" dir={isAr ? 'rtl' : 'ltr'}>
      <p className="chats-composer__off" role="status">{isAr ? 'الإرسال ينتظر ربط النظام. المسودة محفوظة على هذا الجهاز.' : 'Sending awaits the CRM connection. Your draft is saved on this device.'}</p>
      <div className="chats-composer__row">
        <textarea
          aria-label={isAr ? 'مسودة الرسالة' : 'Message draft'}
          dir="auto"
          className="chats-composer__input"
          rows={2}
          value={text}
          placeholder={isAr ? 'اكتب مسودة…' : 'Write a draft…'}
          onChange={(e) => { setText(e.target.value); saveDraftText(key, e.target.value); }}
        />
        <Button
          tone="main"
          className="chats-composer__send"
          icon={<Send className={isAr ? 'chats-flip' : undefined} />}
          disabled
          aria-label={isAr ? 'إرسال' : 'Send'}
        >
          {isAr ? 'إرسال' : 'Send'}
        </Button>
      </div>
    </div>
  );
}

/**
 * Chips for scheduled messages waiting in the delivery queue for this chat.
 * Hidden when empty. Each chip shows the delivery time + body preview and
 * cancels with one click (DELETE while still queued).
 */
function ScheduledStrip({
  deviceId,
  phone,
  refreshKey,
  isAr,
  notify,
}: {
  deviceId: string | null;
  phone: string | null;
  refreshKey: number;
  isAr: boolean;
  notify: (text: string, tone: NoticeTone) => void;
}) {
  const [items, setItems] = useState<ScheduledChatMessage[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [cancelingId, setCancelingId] = useState<string | null>(null);
  const [cancelingAll, setCancelingAll] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [localRefresh, setLocalRefresh] = useState(0);

  const load = useCallback(async (signal: { cancelled: boolean }) => {
    if (!deviceId || !phone) return;
    try {
      const messages = await listScheduledMessages(deviceId, phone);
      if (!signal.cancelled) {
        setItems(messages);
        setLoadFailed(false);
      }
    } catch (err) {
      // Inline (not a message over the screen) — this fires on every chat open; a flaky queue
      // read shouldn't spam. Still visible + logged, never silent.
      console.error('[ScheduledStrip] failed to load scheduled messages', err);
      if (!signal.cancelled) setLoadFailed(true);
    }
  }, [deviceId, phone]);

  useEffect(() => {
    const signal = { cancelled: false };
    setItems([]);
    setLoadFailed(false);
    setExpanded(false);
    void load(signal);
    return () => { signal.cancelled = true; };
  }, [load, refreshKey, localRefresh]);

  const cancel = async (id: string) => {
    setCancelingId(id);
    try {
      await cancelScheduledMessage(id);
      setItems((prev) => prev.filter((m) => m.id !== id));
      notify(isAr ? 'أُلغيت الرسالة المجدولة' : 'Scheduled message canceled', 'success');
    } catch (err) {
      notify(failureWords(err, isAr), 'error');
      // The queue may have already delivered it — re-sync.
      setLocalRefresh((k) => k + 1);
    } finally {
      setCancelingId(null);
    }
  };

  const cancelAll = async () => {
    if (cancelingAll) return;
    setCancelingAll(true);
    let failed = 0;
    for (const m of items) {
      try {
        await cancelScheduledMessage(m.id);
        setItems((prev) => prev.filter((x) => x.id !== m.id));
      } catch {
        failed++;
      }
    }
    setCancelingAll(false);
    if (failed > 0) {
      notify(
        isAr ? `تعذّر إلغاء ${failed} من الرسائل المجدولة` : `Couldn't cancel ${failed} scheduled message(s)`,
        'error',
      );
      // Some may have already delivered — re-sync with the queue.
      setLocalRefresh((k) => k + 1);
    } else {
      notify(isAr ? 'أُلغيت كل الرسائل المجدولة' : 'All scheduled messages canceled', 'success');
    }
  };

  if (loadFailed) {
    return (
      <FailureBanner
        message={isAr ? 'تعذر تحميل الرسائل المجدولة' : 'Couldn’t load scheduled messages'}
        attempt={localRefresh + 1}
        onRetry={() => setLocalRefresh((k) => k + 1)}
        onClose={() => setLoadFailed(false)}
      />
    );
  }

  if (items.length === 0) return null;

  const chip = (m: ScheduledChatMessage) => (
    <div key={m.id} className="chats-file chats-file--sand">
      <span className="chats-file__icon" aria-hidden="true"><Clock /></span>
      <span className="chats-file__copy">
        <span className="chats-file__name">
          {isAr ? 'مجدولة — ' : 'Scheduled — '}
          <Num>{m.deliverAt ? formatScheduleTime(m.deliverAt, isAr) : (isAr ? 'قريبًا' : 'soon')}</Num>
        </span>
        <span className="chats-file__meta" dir="auto">
          {m.hasMedia && (
            <span className="chats-file__tag">
              <Paperclip aria-hidden="true" className="chats-chip-icon" />
              {isAr ? 'مرفق' : 'attachment'}
            </span>
          )}
          {m.body ?? ''}
        </span>
      </span>
      <IconButton
        label={isAr ? 'إلغاء الرسالة المجدولة' : 'Cancel scheduled message'}
        icon={<X />}
        onClick={() => void cancel(m.id)}
        disabled={cancelingId === m.id || cancelingAll}
        aria-busy={cancelingId === m.id || undefined}
      />
    </div>
  );

  // Up to 2 queued messages render as full chips. More (e.g. a listing
  // message's photo gallery = 1 text + ~9 media) collapse into ONE compact
  // summary row so the thread stays usable — expandable to a scrollable
  // list, with a cancel-all.
  if (items.length <= 2) {
    return <div className="chats-scheduled">{items.map(chip)}</div>;
  }

  const mediaCount = items.filter((m) => m.hasMedia).length;
  const firstAt = items[0]?.deliverAt ?? null;

  return (
    <div className="chats-scheduled">
      <div className="chats-file chats-file--sand">
        <span className="chats-file__icon" aria-hidden="true"><Clock /></span>
        <span className="chats-file__copy">
          <span className="chats-file__name">
            <Num>{isAr ? `${items.length} رسائل مجدولة` : `${items.length} scheduled messages`}</Num>
            {mediaCount > 0 && <Num> {isAr ? `(منها ${mediaCount} مرفق)` : `(${mediaCount} with media)`}</Num>}
          </span>
          <span className="chats-file__meta">
            {isAr ? 'أولها ' : 'First '}
            <Num>{firstAt ? formatScheduleTime(firstAt, isAr) : (isAr ? 'قريبًا' : 'soon')}</Num>
          </span>
        </span>
        <Button tone="quiet" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
          {expanded ? (isAr ? 'إخفاء' : 'Hide') : (isAr ? 'عرض الكل' : 'Show all')}
        </Button>
        <Button tone="quiet" icon={<X />} busy={cancelingAll} onClick={() => void cancelAll()}>
          {isAr ? 'إلغاء الكل' : 'Cancel all'}
        </Button>
      </div>
      {expanded && <div className="chats-scheduled__list">{items.map(chip)}</div>}
    </div>
  );
}

/**
 * Compact WhatsApp-style attachment tray: local files render as a row of small
 * square thumbnails side by side (not one big card each). Clicking a thumbnail
 * opens a full preview (P9.4: over the page, never leaving it); the × on each removes just that file.
 */
function AttachmentTray({
  files,
  isAr,
  onRemove,
}: {
  files: File[];
  isAr: boolean;
  onRemove: (index: number) => void;
}) {
  // One object URL per file, revoked as the set changes / on unmount so large
  // videos don't leak. Keyed by identity+size so re-picks don't churn URLs.
  const urls = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);

  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const tileKind = (f: File): 'image' | 'video' | 'audio' | 'document' => {
    if (f.type.startsWith('image/')) return 'image';
    if (f.type.startsWith('video/')) return 'video';
    if (f.type.startsWith('audio/')) return 'audio';
    return 'document';
  };

  return (
    <div className="chats-tray">
      {files.map((f, i) => {
        const kind = tileKind(f);
        const previewable = kind === 'image' || kind === 'video' || kind === 'audio';
        return (
          <div key={`${f.name}-${f.size}-${i}`} className="chats-tray__item">
            <button
              type="button"
              onClick={() => previewable && setLightboxIndex(i)}
              className="chats-tray__tile"
              title={f.name}
              aria-label={previewable ? (isAr ? `معاينة ${f.name}` : `Preview ${f.name}`) : f.name}
            >
              {kind === 'image' && <img src={urls[i]} alt="" className="chats-tray__media" />}
              {kind === 'video' && (
                <span className="chats-tray__video">
                  {/* muted video acts as a poster frame; the icon marks it playable */}
                  <video src={urls[i]} muted className="chats-tray__media" />
                  <span className="chats-tray__play" aria-hidden="true"><Play fill="currentColor" /></span>
                </span>
              )}
              {kind === 'audio' && <Mic aria-hidden="true" className="chats-tray__icon" />}
              {kind === 'document' && (
                <span className="chats-tray__doc">
                  <FileText aria-hidden="true" className="chats-tray__icon" />
                  <span className="chats-tray__doc-name">{f.name}</span>
                </span>
              )}
            </button>
            <IconButton
              className="chats-tray__remove"
              label={isAr ? `إزالة ${f.name}` : `Remove ${f.name}`}
              icon={<X />}
              onClick={() => onRemove(i)}
            />
          </div>
        );
      })}

      {lightboxIndex !== null && (
        <AttachmentLightbox
          files={files}
          urls={urls}
          index={lightboxIndex}
          isAr={isAr}
          onIndex={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      )}
    </div>
  );
}

/** Full-screen preview of one attachment, with prev/next across the set (the standard pop-up, full screen on a phone). */
function AttachmentLightbox({
  files,
  urls,
  index,
  isAr,
  onIndex,
  onClose,
}: {
  files: File[];
  urls: string[];
  index: number;
  isAr: boolean;
  onIndex: (i: number) => void;
  onClose: () => void;
}) {
  const f = files[index];
  const url = urls[index];
  const many = files.length > 1;

  useEffect(() => {
    if (!many) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'ArrowRight') onIndex((index + 1) % files.length);
      else if (e.key === 'ArrowLeft') onIndex((index - 1 + files.length) % files.length);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, files.length, onIndex, many]);

  if (!f || !url) return null;
  const kind = f.type.startsWith('image/') ? 'image' : f.type.startsWith('video/') ? 'video' : f.type.startsWith('audio/') ? 'audio' : 'document';
  const Previous = isAr ? ChevronRight : ChevronLeft;
  const Next = isAr ? ChevronLeft : ChevronRight;

  return (
    <Overlay open onClose={onClose} title={f.name} phonePresentation="full-screen">
      <div className="chats-lightbox">
        {kind === 'image' && <img src={url} alt={f.name} className="chats-lightbox__media" />}
        {kind === 'video' && <video src={url} controls autoPlay className="chats-lightbox__media" />}
        {kind === 'audio' && <audio src={url} controls autoPlay className="chats-media__audio" aria-label={f.name} />}
        {kind === 'document' && (
          <div className="chats-lightbox__doc">
            <FileText aria-hidden="true" />
            <span>{f.name}</span>
          </div>
        )}
        {many && (
          <div className="chats-lightbox__nav">
            <IconButton label={isAr ? 'السابق' : 'Previous'} icon={<Previous />} onClick={() => onIndex((index - 1 + files.length) % files.length)} />
            <Num className="chats-lightbox__count">{`${index + 1}/${files.length}`}</Num>
            <IconButton label={isAr ? 'التالي' : 'Next'} icon={<Next />} onClick={() => onIndex((index + 1) % files.length)} />
          </div>
        )}
      </div>
    </Overlay>
  );
}

function AttachmentChip({
  attachment,
  isAr,
  onRemove,
}: {
  attachment: Attachment;
  isAr: boolean;
  onRemove: () => void;
}) {
  const { name, sizeBytes, mime } = attachmentMeta(attachment);
  const Icon = mime?.startsWith('image/')
    ? ImageIcon
    : mime?.startsWith('video/')
      ? Video
      : mime?.startsWith('audio/')
        ? Mic
        : FileText;

  // Preview the ACTUAL bytes before sending, so nobody fires off the wrong
  // photo. Only a locally-picked file has bytes in the browser; a template
  // attachment is a server-side reference and keeps the compact chip.
  const localFile = attachment.kind === 'local' ? attachment.file : null;
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!localFile) { setPreviewUrl(null); return; }
    const isPreviewable =
      localFile.type.startsWith('image/') ||
      localFile.type.startsWith('video/') ||
      localFile.type.startsWith('audio/');
    if (!isPreviewable) { setPreviewUrl(null); return; }
    const url = URL.createObjectURL(localFile);
    setPreviewUrl(url);
    // Revoke on swap/unmount — object URLs leak the whole file otherwise.
    return () => URL.revokeObjectURL(url);
  }, [localFile]);

  return (
    <div className="chats-file">
      <span className="chats-file__icon" aria-hidden="true"><Icon /></span>
      <span className="chats-file__copy">
        <span className="chats-file__name"><FileName name={name} /></span>
        <span className="chats-file__meta">
          <Num>{fileSize(sizeBytes, isAr ? 'ar' : 'en')}</Num>
          {attachment.kind === 'template' && <span> · {isAr ? 'من قالب' : 'from template'}</span>}
        </span>
        {previewUrl && localFile && (
          <span className="chats-file__preview">
            {localFile.type.startsWith('image/') && <img src={previewUrl} alt={name} />}
            {localFile.type.startsWith('video/') && <video src={previewUrl} controls />}
            {localFile.type.startsWith('audio/') && <audio src={previewUrl} controls className="chats-media__audio" aria-label={name} />}
          </span>
        )}
      </span>
      <IconButton label={isAr ? 'إزالة المرفق' : 'Remove attachment'} icon={<X />} onClick={onRemove} />
    </div>
  );
}

function attachmentMeta(att: Attachment): { name: string; sizeBytes: number | null; mime: string | null } {
  if (att.kind === 'local') {
    return { name: att.file.name, sizeBytes: att.file.size, mime: att.file.type };
  }
  return { name: att.filename ?? 'attachment', sizeBytes: att.size, mime: att.mime };
}
