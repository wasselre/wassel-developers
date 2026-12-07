import { useMemo, useState } from 'react';
import { useAppStore } from '@/stores/appStore';
import type { AppRecord } from '@/types';
import StartChatModal from '@/pages/Chats/components/StartChatModal';
import ProjectFilePickerModal from '@/pages/Chats/components/ProjectFilePickerModal';
import ProjectMessageComposeStep from '@/pages/Chats/components/ProjectMessageComposeStep';
import { resolveClientSlugs, recordToPickedClient, type PickedClient } from '@/pages/Chats/components/ClientPicker';
import { chatPdfFromClient } from '@/lib/projects/sendPdfToChat';
import { mintTrackedLink } from '@/lib/trackedLinks/client';
import { replaceLinksInMessage } from '@/lib/trackedLinks/text';
import { serviceOn } from '@/lib/services';

/**
 * "WhatsApp this project" flow — launched from a Suggested Projects / Finder /
 * Client-Options card. Text → files → chat:
 *
 *   1. TEXT  — `ProjectMessageComposeStep` (saved message / AI rewrite / fact-check /
 *              language toggle / save-as-template). Shared with the bulk wizard.
 *   2. LINKS — this customer's tracked links + one cover photo replace the
 *              files (2026-09-29). Only when the link can't be minted (no
 *              client phone, or the mint fails — toasted) does the rep pick
 *              files instead:
 *      FILES — pick which linked files (photos/videos/PDFs) to send.
 *   3. CHAT  — StartChatModal opens on the client with the text + selected media.
 */

interface Props {
  isAr: boolean;
  /** all_projects record id (the suggestion card's project_id). */
  projectId: string;
  projectName: string;
  /** The follow-up's client record — preselected as the chat recipient. */
  clientRec: AppRecord | null;
  onClose: () => void;
  /** The open chat's line, when opened from a chat: the composer sends from it. */
  deviceId?: string | null;
}

type Phase = 'compose' | 'files' | 'chat';

export default function ProjectWhatsAppFlow({ isAr, projectId, projectName, clientRec, onClose, deviceId }: Props) {
  const L = (ar: string, en: string) => (isAr ? ar : en);
  const models = useAppStore((s) => s.models);
  const addToast = useAppStore((s) => s.addToast);

  const clientsModel = useMemo(() => models.find((m) => m.name === 'clients'), [models]);
  const linksOn = serviceOn('/api/tracked-links/create');
  // With neither links nor a media send, the message goes out as text alone.
  const afterText: Phase = serviceOn('/api/whatsapp/send-media-batch') ? 'files' : 'chat';

  const [phase, setPhase] = useState<Phase>('compose');
  const [chatBody, setChatBody] = useState('');
  const [selectedRefs, setSelectedRefs] = useState<string[]>([]);

  // Recipient PickedClient from the follow-up's client record.
  const pickedClient: PickedClient | null = useMemo(() => {
    if (!clientRec || !clientsModel) return null;
    return recordToPickedClient(clientRec, resolveClientSlugs(clientsModel), isAr);
  }, [clientRec, clientsModel, isAr]);

  const acceptText = async (text: string) => {
    setChatBody(text);
    const wid = chatPdfFromClient(clientRec)?.chatWid ?? null;
    if (!linksOn) { setPhase(afterText); return; }
    if (!wid) { setPhase('files'); return; }
    try {
      const lang: 'ar' | 'en' = /[؀-ۿ]/.test(text) ? 'ar' : 'en';
      const link = await mintTrackedLink({ projectId, chatWid: wid, lang, sentVia: 'rep' });
      if (!link.block) { setPhase('files'); return; }
      setChatBody(replaceLinksInMessage(text, link.block));
      setSelectedRefs(link.coverFileId ? [link.coverFileId] : []);
      setPhase('chat');
    } catch (err) {
      console.error('[ProjectWhatsAppFlow] tracked link failed — picking files instead:', err);
      addToast(L('تعذّر إنشاء روابط التتبع — اختر الملفات لإرسالها', 'Could not create tracked links — pick the files to send'), 'error');
      setPhase('files');
    }
  };

  if (phase === 'compose') {
    return (
      <ProjectMessageComposeStep
        isAr={isAr}
        projectId={projectId}
        projectName={projectName}
        tracksLinks={linksOn}
        primaryLabel={linksOn ? L('التالي: الرسالة مع الروابط', 'Next: message with links') : afterText === 'chat' ? L('التالي: المحادثة', 'Next: the chat') : undefined}
        onAccept={({ text }) => void acceptText(text)}
        onCancel={onClose}
      />
    );
  }

  if (phase === 'files') {
    return (
      <ProjectFilePickerModal
        allProjectId={projectId}
        projectName={projectName}
        isAr={isAr}
        // Same smart default as the bulk flow: pre-check the brochure + top-3
        // photos (not every file), and send them documents→photos→videos so the
        // send reads text → PDF → pictures. The rep can still tick/untick.
        preselect="bulk"
        onConfirm={(refs) => { setSelectedRefs(refs); setPhase('chat'); }}
        onClose={onClose}
      />
    );
  }

  // phase === 'chat'
  return (
    <StartChatModal
      initialClient={pickedClient}
      initialBody={chatBody}
      initialImageFileIds={selectedRefs}
      initialDeviceId={deviceId}
      onClose={onClose}
      onSent={() => { addToast(L('تم إرسال الرسالة', 'Message sent'), 'success'); onClose(); }}
    />
  );
}
