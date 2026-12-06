import { templateBody, type CloudTemplate } from '@/lib/whatsappCloud/data';
import type { PreviewButton, PreviewHeader, PreviewMessage } from './PhonePreview';

/** A saved template as the phone preview draws it: its title, body, footer and buttons as Meta keeps them. */
export function previewOfTemplate(template: CloudTemplate): PreviewMessage {
  const parts = template.components ?? [];
  const find = (type: string) => parts.find((part) => (part.type ?? '').toUpperCase() === type);
  const head = find('HEADER');
  const format = (head?.format ?? '').toUpperCase();
  const header: PreviewHeader = !head ? null
    : format === 'IMAGE' ? { kind: 'image' } : format === 'VIDEO' ? { kind: 'video' } : format === 'DOCUMENT' ? { kind: 'document' }
      : { kind: 'text', text: head.text ?? '' };
  const buttons: PreviewButton[] = (find('BUTTONS')?.buttons ?? [])
    .map((button) => ({ kind: (button.type ?? '').toUpperCase() === 'URL' ? 'url' as const : 'reply' as const, text: button.text ?? '' }));
  return { header, body: templateBody(template).text, footer: find('FOOTER')?.text ?? '', buttons };
}
