/** A WhatsApp chat on the customer's phone, and in a browser on a laptop. Approved by Saad, 13 Dec 2026. */
import { Fragment, type ReactNode } from 'react';
import { Avatar, BROWSER, Browser, HomeBar, Shape, StatusBar, type ShapeName } from './parts';

export interface WhatsAppButton { text: string; /** A quick reply when left out. */ kind?: 'link' | 'phone' | 'reply' | 'copy' | 'form' }
export interface WhatsAppMessage {
  header?: { type: 'text'; text: string } | { type: 'image' | 'video' | 'document' | 'location'; url?: string; name?: string };
  body: string;
  footer?: string;
  buttons?: WhatsAppButton[];
}
/** One line of a conversation the page itself holds: `in` on the near side, white; `out` on the far side, green. */
export interface ChatLine { key: string; side: 'in' | 'out'; content: ReactNode; /** Not a real message: a note in the chat. */ note?: boolean }
export interface ChatFacts {
  ar: boolean;
  view: 'phone' | 'laptop';
  name: string;
  avatarUrl?: string;
  approvedName: boolean;
  /** Under the name, instead of «Business account». */
  under?: ReactNode;
  message?: WhatsAppMessage;
  /** A conversation instead of one template. */
  lines?: readonly ChatLine[];
  day?: string;
  /** The messages must be read here, not only seen: they keep 14 px on the screen, as on a phone set to larger text. */
  readable?: boolean;
  emptyText: string;
  reply?: string;
  answer?: string;
}

const WORDS = {
  ar: { business: 'حساب أعمال', today: 'اليوم', notice: 'تستخدم هذه المنشأة خدمة آمنة من Meta لإدارة هذه المحادثة. اضغط لمعرفة المزيد.', message: 'رسالة', picture: 'صورة', video: 'فيديو', document: 'مستند', location: 'موقع', chats: 'الدردشات' },
  en: { business: 'Business account', today: 'Today', notice: 'This business uses a secure service from Meta to manage this chat. Tap to learn more.', message: 'Message', picture: 'Picture', video: 'Video', document: 'Document', location: 'Location', chats: 'Chats' },
} as const;

/** WhatsApp's own marks, *bold*, _italic_ and ~struck~; a {{1}} still without its sample value stays a grey mark. */
function Formatted({ text }: { text: string }) {
  return (
    <>{text.split(/(\{\{\s*[\w]+\s*\}\}|\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g).map((part, key) => {
      if (/^\{\{.*\}\}$/.test(part)) return <bdi key={key} className="chat-value">{part.replace(/\s/g, '')}</bdi>;
      const inner = part.slice(1, -1);
      if (part.length > 2 && /^\*.*\*$/.test(part)) return <b key={key}>{inner}</b>;
      if (part.length > 2 && /^_.*_$/.test(part)) return <i key={key}>{inner}</i>;
      if (part.length > 2 && /^~.*~$/.test(part)) return <s key={key}>{inner}</s>;
      return <Fragment key={key}>{part}</Fragment>;
    })}</>
  );
}
/** The time on a line's end; it takes its own room, so it never touches the words. */
function Time({ at, read = false }: { at: string; read?: boolean }) {
  return <span className="chat-time" aria-hidden="true"><bdi dir="ltr">{at}</bdi>{read && <svg width="17" height="11" viewBox="0 0 17 11" fill="none" stroke="currentColor" strokeWidth="1.600" strokeLinecap="round" strokeLinejoin="round" focusable="false"><path d="M1 6l3 3.500L10.500 1.500M7.500 8.500l1 1L15.500 1.500" /></svg>}</span>;
}
const BUTTON_SHAPE: Record<NonNullable<WhatsAppButton['kind']>, ShapeName> = { link: 'open', phone: 'phone', reply: 'reply', copy: 'copy', form: 'list' };

function Template({ facts, message }: { facts: ChatFacts; message: WhatsAppMessage }) {
  const { header, body, footer, buttons = [] } = message, words = WORDS[facts.ar ? 'ar' : 'en'];
  const media = header && header.type !== 'text' ? header : null;
  return (
    <div className="chat-bubble chat-bubble--template">
      {media && (
        <div className={`chat-media chat-media--${media.type}`}>
          {media.url && media.type === 'image' ? <img src={media.url} alt={media.name ?? words.picture} />
            : <span><Shape name={media.type === 'image' ? 'picture' : media.type === 'video' ? 'play' : media.type === 'document' ? 'file' : 'pin'} size={34} width={1.6} />{media.name ?? (media.type === 'image' ? words.picture : words[media.type])}</span>}
        </div>
      )}
      <div className="chat-words">
        {header?.type === 'text' && header.text && <p className="chat-title" dir="auto"><Formatted text={header.text} /></p>}
        <p dir="auto">{body.trim() ? <Formatted text={body} /> : <span className="chat-quiet">{facts.emptyText}</span>}</p>
        <div className="chat-end">{footer ? <span className="chat-quiet" dir="auto">{footer}</span> : <span />}<Time at="9:38" /></div>
      </div>
      {buttons.map((button, key) => <div key={key} className="chat-button"><Shape name={BUTTON_SHAPE[button.kind ?? 'reply']} size={17} /><span dir="auto">{button.text}</span></div>)}
    </div>
  );
}

/** The messages: real, readable content, unlike the drawn app around them. */
function Messages({ facts }: { facts: ChatFacts }) {
  const words = WORDS[facts.ar ? 'ar' : 'en'];
  if (facts.lines) {
    return (
      <>
        {facts.day && <span className="chat-day">{facts.day}</span>}
        {facts.lines.length === 0 && <p className="chat-day">{facts.emptyText}</p>}
        {facts.lines.map((line) => <div key={line.key} className={`chat-bubble${line.side === 'out' ? ' chat-bubble--out' : ''}${line.note ? ' chat-bubble--note' : ''}`}><div className="chat-line" dir="auto">{line.content}</div></div>)}
      </>
    );
  }
  return (
    <>
      <span className="chat-day" aria-hidden="true">{words.today}</span>
      <span className="chat-notice" aria-hidden="true">{words.notice}</span>
      {facts.message && <Template facts={facts} message={facts.message} />}
      {facts.reply && <div className="chat-bubble chat-bubble--out"><p className="chat-short" dir="auto">{facts.reply}<Time at="9:40" read /></p></div>}
      {facts.answer && <div className="chat-bubble"><p className="chat-short" dir="auto">{facts.answer}<Time at="9:41" /></p></div>}
    </>
  );
}
function Head({ facts, children }: { facts: ChatFacts; children?: ReactNode }) {
  return (
    <div className="chat-head">
      {facts.view === 'phone' && <Shape name="back" size={23} width={2.2} flip={facts.ar} />}
      <Avatar facts={facts} size={38} />
      <span className="chat-head__names"><b><bdi>{facts.name}</bdi>{facts.approvedName && <svg className="chat-approved" width="15" height="15" viewBox="0 0 24 24" focusable="false"><path fill="#1d9bf0" d="M12 1l3 2.300 3.700-.2 1 3.600 3.100 2-1.300 3.500 1.300 3.500-3.100 2-1 3.600-3.700-.2L12 23.400l-3-2.300-3.700.2-1-3.600-3.100-2 1.300-3.500-1.300-3.500 3.100-2 1-3.600 3.700.2z" /><path d="M7.500 12.200l3 3 6-6.400" fill="none" stroke="#fff" strokeWidth="2.200" strokeLinecap="round" strokeLinejoin="round" /></svg>}</b><small>{facts.under ?? WORDS[facts.ar ? 'ar' : 'en'].business}</small></span>
      {children}
    </div>
  );
}
const Bar = ({ facts }: { facts: ChatFacts }) => (
  <div className="chat-bar"><Shape name="add" size={25} /><span>{WORDS[facts.ar ? 'ar' : 'en'].message}<Shape name="smile" size={20} width={1.7} /></span>{facts.view === 'phone' && <Shape name="camera" size={23} />}<Shape name="mic" size={23} /></div>
);

/** `thread` wraps the messages: the one part of the screen that can be read and scrolled. */
export function whatsappScreen(facts: ChatFacts, thread: (messages: ReactNode) => ReactNode): ReactNode {
  const messages = thread(<Messages facts={facts} />);
  if (facts.view === 'phone') {
    return (
      <div className={facts.readable ? 'chat chat--readable' : 'chat'}>
        <div className="chat-top" aria-hidden="true"><StatusBar /><Head facts={facts}><Shape name="camcorder" size={24} /><Shape name="phone" size={21} /></Head></div>
        {messages}
        <div className="chat-foot" aria-hidden="true"><Bar facts={facts} /><HomeBar /></div>
      </div>
    );
  }
  const words = WORDS[facts.ar ? 'ar' : 'en'];
  return (
    <>
      <div aria-hidden="true"><Browser title="WhatsApp" address="web.whatsapp.com" /></div>
      <div className="chat-web" style={{ top: BROWSER }}>
        {/* Other chats only as grey shapes: nobody is made up. */}
        <div className="chat-list" aria-hidden="true"><h4>{words.chats}</h4><span data-on><Avatar facts={facts} size={42} /><span><b className="drawn-line">{facts.name}</b><small className="drawn-line">{(facts.answer ?? facts.message?.body ?? '').replace(/[*_~]/g, '')}</small></span></span>{[0, 1, 2, 3, 4].map((key) => <span key={key}><i /><span><u /><u /></span></span>)}</div>
        <div className="chat"><div className="chat-top" aria-hidden="true"><Head facts={facts}><Shape name="search" size={21} /></Head></div>{messages}<div className="chat-foot" aria-hidden="true"><Bar facts={facts} /></div></div>
      </div>
    </>
  );
}
