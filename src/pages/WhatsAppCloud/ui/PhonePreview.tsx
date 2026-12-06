// A phone showing one WhatsApp chat, so a template or broadcast can be seen as the customer will see it while it is
// being written. Drawing only: it reads the draft and sends nothing.
// Frame idea from 21st.dev "Iphone Mockup" by @lovesickfromthe6ix (licence not shown: idea only, no code copied);
// drawn in the B1 colours, with the dark shade band allowed for dark headers (B1.8).
import { Fragment, type ReactNode } from 'react';
import { CornerUpLeft, ExternalLink, FileText, Image as ImageIcon, Video, BadgeCheck } from 'lucide-react';
import '@/components/ui/standard/tokens.css';
import './waui.css';

export type PreviewHeader = { kind: 'text'; text: string } | { kind: 'image' | 'video' | 'document' } | null;
export interface PreviewButton { kind: 'reply' | 'url'; text: string }
export interface PreviewMessage {
  header?: PreviewHeader;
  body: string;
  footer?: string;
  buttons?: PreviewButton[];
}

/** WhatsApp's own marks for bold (*x*) and italic (_x_), drawn as the customer's phone draws them. */
function formatted(text: string): ReactNode[] {
  const parts = text.split(/(\*[^*\n]+\*|_[^_\n]+_)/g);
  return parts.map((part, index) => {
    if (/^\*[^*\n]+\*$/.test(part)) return <strong key={index}>{part.slice(1, -1)}</strong>;
    if (/^_[^_\n]+_$/.test(part)) return <em key={index}>{part.slice(1, -1)}</em>;
    return <Fragment key={index}>{part}</Fragment>;
  });
}

/** The body with each {{n}} replaced by its example; a value with no example stays visible as a marked {{n}}. */
export function filledBody(body: string, values: readonly string[]): ReactNode[] {
  const pieces = body.split(/(\{\{\s*\d+\s*\}\})/g);
  return pieces.flatMap((piece, index) => {
    const match = /^\{\{\s*(\d+)\s*\}\}$/.exec(piece);
    if (!match) return formatted(piece).map((node, n) => <Fragment key={`${index}-${n}`}>{node}</Fragment>);
    const value = values[Number(match[1]) - 1]?.trim();
    return value ? [<mark key={index} className="wa-phone__value">{value}</mark>] : [<mark key={index} className="wa-phone__value wa-phone__value--empty"><bdi dir="ltr">{`{{${match[1]}}}`}</bdi></mark>];
  });
}

const MEDIA = {
  image: { icon: ImageIcon, en: 'Picture', ar: 'صورة' },
  video: { icon: Video, en: 'Video', ar: 'فيديو' },
  document: { icon: FileText, en: 'Document', ar: 'مستند' },
} as const;

export function PhonePreview({ message, values = [], businessName, ar, caption }: {
  message: PreviewMessage; values?: readonly string[]; businessName: string; ar: boolean; caption?: string;
}) {
  const t = (en: string, arText: string) => (ar ? arText : en);
  const header = message.header ?? null;
  const buttons = (message.buttons ?? []).filter((button) => button.text.trim());
  const empty = !message.body.trim() && !(header && header.kind === 'text' && header.text.trim());
  const initial = businessName.trim().charAt(0) || 'W';
  return (
    <figure className="wa-phone" dir={ar ? 'rtl' : 'ltr'} aria-label={t('Preview of the message on a phone', 'معاينة الرسالة على الهاتف')}>
      <div className="wa-phone__frame">
        <div className="wa-phone__top">
          <span className="wa-phone__avatar" aria-hidden="true">{initial}</span>
          <span className="wa-phone__who">
            <span className="wa-phone__name"><bdi>{businessName}</bdi><BadgeCheck aria-hidden="true" /></span>
            <span className="wa-phone__sub">{t('Business account', 'حساب تجاري')}</span>
          </span>
        </div>
        <div className="wa-phone__chat">
          <span className="wa-phone__day">{t('Today', 'اليوم')}</span>
          {empty ? <p className="wa-phone__placeholder">{t('Start writing: the message appears here as the customer sees it.', 'ابدأ الكتابة: تظهر الرسالة هنا كما يراها العميل.')}</p> : (
            <div className="wa-phone__message">
              <div className="wa-phone__bubble" dir="auto">
                {header && header.kind !== 'text' && (() => { const media = MEDIA[header.kind]; const Icon = media.icon; return <div className="wa-phone__media"><Icon aria-hidden="true" /><span>{ar ? media.ar : media.en}</span></div>; })()}
                {header && header.kind === 'text' && header.text.trim() && <p className="wa-phone__header">{filledBody(header.text, values)}</p>}
                {message.body.trim() && <p className="wa-phone__body">{filledBody(message.body, values)}</p>}
                {message.footer?.trim() && <p className="wa-phone__footer">{message.footer}</p>}
                <span className="wa-phone__time"><bdi dir="ltr">{ar ? '10:24 ص' : '10:24 AM'}</bdi></span>
              </div>
              {buttons.length > 0 && <ul className="wa-phone__buttons">{buttons.map((button, index) => (
                <li key={index}>{button.kind === 'url' ? <ExternalLink aria-hidden="true" /> : <CornerUpLeft aria-hidden="true" />}<span dir="auto">{button.text}</span></li>
              ))}</ul>}
            </div>
          )}
        </div>
      </div>
      {caption && <figcaption className="wa-phone__caption">{caption}</figcaption>}
    </figure>
  );
}
