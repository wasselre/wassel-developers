import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

const { fetchFileBlob } = vi.hoisted(() => ({ fetchFileBlob: vi.fn() }));
vi.mock('@/lib/haberchat/client', () => ({ fetchFileBlob, HaberchatClientError: class extends Error {} }));
vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (s: object) => unknown) => selector({ models: [], records: {} }) }));

import MessageBubble from './MessageBubble';
import type { ChatMessage } from '@/types';

function message(overrides: Partial<ChatMessage>): ChatMessage {
  return {
    id: 'false_966500000001@c.us_3EB0A1',
    chat_wid: '966500000001@c.us',
    flow: 'in',
    kind: 'document',
    body: null,
    from_phone: '966500000001',
    to_phone: null,
    ack: null,
    date: '2026-10-16T10:00:00.000Z',
    media_file_id: 'wf_rep/3EB0A1.pdf',
    media_mime: 'application/pdf',
    media_size: 5_452_595,
    media_caption: null,
    reference: null,
    quoted: null,
    ...overrides,
  };
}

describe('chat bubble media', () => {
  it('shows a document as a tap-to-download chip with its size, not as a download in progress', () => {
    const html = renderToStaticMarkup(<MessageBubble message={message({})} isAr={false} />);
    expect(html).toContain('<button type="button"');
    expect(html).toContain('5.2 MB');
    expect(html).not.toContain('animate-spin');
    expect(html).not.toContain('href=');
    expect(fetchFileBlob).not.toHaveBeenCalled();
  });

  it('still loads an image, a video and a voice note with the bubble', () => {
    for (const media of [
      { kind: 'image', media_file_id: 'wf_rep/3EB0A2.jpeg', media_mime: 'image/jpeg' },
      { kind: 'video', media_file_id: 'wf_rep/3EB0A3.mp4', media_mime: 'video/mp4' },
      { kind: 'audio', media_file_id: 'wf_rep/3EB0A4.oga', media_mime: 'audio/ogg' },
    ]) {
      const html = renderToStaticMarkup(<MessageBubble message={message(media)} isAr={false} />);
      expect(html).toContain('animate-spin');
      expect(html).not.toContain('<button');
    }
  });

  it('names a document by its own file name, else by its type, never by its storage ref', () => {
    const named = renderToStaticMarkup(<MessageBubble message={message({ media_filename: 'مساكن لافندر · الملف التعريفي.pdf' })} isAr />);
    // The name and its extension are isolated parts (B6.6), so the text is read without the markup.
    expect(named.replace(/<[^>]+>/g, '')).toContain('مساكن لافندر · الملف التعريفي.pdf');
    const unnamed = renderToStaticMarkup(<MessageBubble message={message({})} isAr />);
    expect(unnamed).toContain('مستند PDF');
    expect(unnamed).not.toContain('wf_');
    expect(renderToStaticMarkup(<MessageBubble message={message({ body: 'بروشور المشروع' })} isAr={false} />)).toContain('PDF document');
  });
});
