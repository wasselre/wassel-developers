// A template as the customer receives it: the real WhatsApp chat on the shared phone (Saad, 13 Dec 2026), drawn from the
// template's own parts, with its sample values in place. Nothing is sent, and no reply is made up.
import { DevicePreview } from '@/components/ui/standard/DevicePreview';
import { WhatsAppPreview, withSamples, type WhatsAppButton, type WhatsAppMessage } from '@/components/ui/standard/WhatsAppPreview';
import type { CloudTemplate, OfficialLine } from '@/lib/whatsappCloud/data';

const BUTTONS: Record<string, WhatsAppButton['kind']> = { URL: 'link', PHONE_NUMBER: 'phone', COPY_CODE: 'copy', FLOW: 'form' };
const MEDIA = { IMAGE: 'image', VIDEO: 'video', DOCUMENT: 'document', LOCATION: 'location' } as const;

/** WhatsApp's message and Meta's own sample values, from a template's parts. A header file is said by its kind: Meta keeps the file. */
export function templateMessage(components: CloudTemplate['components'] | null): { message: WhatsAppMessage; samples: string[] } {
  const part = (type: string) => (components ?? []).find((one) => (one.type ?? '').toUpperCase() === type);
  const head = part('HEADER'), body = part('BODY');
  const media = MEDIA[(head?.format ?? '').toUpperCase() as keyof typeof MEDIA];
  return {
    message: {
      header: media ? { type: media } : head?.text ? { type: 'text', text: withSamples(head.text, head.example?.header_text) } : undefined,
      body: body?.text ?? '',
      footer: part('FOOTER')?.text,
      buttons: (part('BUTTONS')?.buttons ?? []).filter((button) => button.text).map((button) => ({ text: button.text!, kind: BUTTONS[(button.type ?? '').toUpperCase()] ?? 'reply' })),
    },
    samples: body?.example?.body_text?.[0] ?? [],
  };
}
/** A broadcast's value {{name|customer}} is the customer's name, or the word after the line when it is not known. */
export const shownValue = (value: string) => value.replace(/\{\{\s*name\s*\|([^}]*)\}\}/g, (_, word: string) => word.trim());

export function TemplatePhone({ message, samples, rtl, line, fallbackName, emptyText, label, caption = null }: {
  message: WhatsAppMessage; samples?: readonly string[]; rtl: boolean;
  /** The line it goes from: its name at Meta, and whether Meta approved that name. */
  line?: OfficialLine; fallbackName: string; emptyText: string; label: string; caption?: string | null;
}) {
  return (
    <DevicePreview label={label} caption={caption}>
      <WhatsAppPreview business={{ name: line?.verified_name ?? fallbackName, nameApproved: Boolean(line?.verified_name) && line?.name_status === 'APPROVED' }}
        message={message} samples={samples?.map(shownValue)} language={rtl ? 'ar' : 'en'} emptyText={emptyText} />
    </DevicePreview>
  );
}
