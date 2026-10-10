import { ExternalLink } from 'lucide-react';
import { manychatConversationUrl } from '@/lib/manychatConversation';
import type { replyApi, ReplyReceipt } from '@/lib/manychatReplies/client';

export interface ManyChatReplyComposerProps {
  accountId: string; contactId: string; isAr: boolean; onRecorded?: (receipt: ReplyReceipt) => void;
  mirroredEventIds?: readonly string[];
  api?: typeof replyApi;
}

// Keep the inbox's existing contract while removing its sending path.
// No drafts, queue requests, polling or keyboard shortcuts run in this footer.
export default function ManyChatReplyComposer({ accountId, contactId, isAr }: ManyChatReplyComposerProps) {
  const url = manychatConversationUrl(accountId, contactId);
  if (!url) return null;
  return <section className="border-t border-sand/30 bg-white px-3 py-2 shrink-0 flex flex-wrap items-center justify-between gap-2" dir={isAr ? 'rtl' : 'ltr'} aria-label={isAr ? 'فتح المحادثة في ManyChat' : 'Open conversation in ManyChat'}>
    <p className="text-xs text-charcoal/60">{isAr ? 'لإرسال رد، افتح هذه المحادثة في ManyChat.' : 'To reply, open this conversation in ManyChat.'}</p>
    <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center justify-center gap-2 rounded-lg bg-copper px-3 py-2 text-sm font-bold text-white hover:bg-terracotta focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-copper focus-visible:ring-offset-2">
      <ExternalLink size={16} />{isAr ? 'فتح في ManyChat' : 'Open in ManyChat'}
    </a>
  </section>;
}
