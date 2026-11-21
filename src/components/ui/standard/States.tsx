import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from './Button';
import { FailureBanner } from './FailureBanner';
import { icons, type StandardIcon } from './icons';
import { standardDirection, useStandardLanguage } from './language';
import { useDelayedFlag } from './useDelayedFlag';
import { userFacingMessage } from './UserFacingError';
import './tokens.css';
import './States.css';

const TEXT = {
  ar: {
    loading: 'جارٍ التحميل…',
    noAccess: 'لا تملك صلاحية هنا',
    grantedBy: 'يمنحك الوصول:',
    generalGrant: 'يمنحك الوصول مدير مساحة العمل من إعدادات الأدوار',
    request: 'اطلب الوصول',
    requested: (who?: string) => (who ? `أرسلنا طلبك إلى ${who}.` : 'أرسلنا طلبك.'),
    requestFailed: 'لم يُرسل الطلب: لا يوجد اتصال. اضغط «اطلب الوصول» مرة أخرى.',
  },
  en: {
    loading: 'Loading…',
    noAccess: 'You do not have access here',
    grantedBy: 'Access is given by:',
    generalGrant: 'The workspace manager gives access in the roles settings',
    request: 'Request access',
    requested: (who?: string) => (who ? `We sent your request to ${who}.` : 'We sent your request.'),
    requestFailed: 'The request was not sent: no connection. Press “Request access” again.',
  },
} as const;

export interface StateAction {
  label: string;
  onClick: () => void | Promise<void>;
  icon?: ReactNode;
  disabledReason?: string;
}

export interface EmptyStateProps {
  /** One line saying what will appear here (W6). */
  message: string;
  /** The first action, drawn as the screen's main button (S1). */
  action?: StateAction;
  icon?: StandardIcon;
}

/** S1: an icon, one line of what will appear, and the first action as the main button. */
export function EmptyState({ message, action, icon: Icon = icons.empty }: EmptyStateProps) {
  const language = useStandardLanguage();
  return (
    <div className="standard-state standard-state--empty" dir={standardDirection(language)}>
      <span className="standard-state__icon"><Icon /></span>
      <p className="standard-state__message">{message}</p>
      {action && <Button icon={action.icon} onClick={action.onClick} disabledReason={action.disabledReason}>{action.label}</Button>}
    </div>
  );
}

/**
 * 'record' draws a whole record page (identity, stage and body) for when nothing of it is shown yet; 'record-body'
 * draws only the body for when the identity and stage are already on screen, so they are not drawn twice.
 */
export type LoadingVariant = 'list' | 'cards' | 'record' | 'record-body' | 'form';

export interface LoadingShapesProps {
  variant: LoadingVariant;
  /** What is loading, read by screen readers ("جارٍ تحميل العملاء"). */
  label?: string;
  /** Milliseconds before the shapes appear (S2: 300). */
  delay?: number;
  rows?: number;
}

function Line({ width, tall = false }: { width: string; tall?: boolean }) {
  return <span className={`standard-loading__line${tall ? ' standard-loading__line--tall' : ''}`} style={{ inlineSize: width }} />;
}

function Shapes({ variant, rows }: { variant: LoadingVariant; rows: number }) {
  const count = Array.from({ length: rows }, (_, index) => index);
  if (variant === 'list') {
    return (
      <div className="standard-loading__list">
        {count.map((index) => (
          <div key={index} className="standard-loading__row">
            <span className="standard-loading__stack"><Line width={index % 2 ? '45%' : '60%'} tall /><Line width="35%" /></span>
            <span className="standard-loading__chip" />
          </div>
        ))}
      </div>
    );
  }
  if (variant === 'cards') {
    return (
      <div className="standard-loading__cards">
        {count.map((index) => (
          <div key={index} className="standard-loading__card">
            <Line width="55%" tall /><Line width="80%" /><Line width="40%" />
          </div>
        ))}
      </div>
    );
  }
  if (variant === 'record' || variant === 'record-body') {
    const body = (
      <>
        <div className="standard-loading__card">
          <Line width="30%" /><Line width="75%" tall /><Line width="60%" />
          <span className="standard-loading__button" />
        </div>
        <div className="standard-loading__card"><Line width="85%" /><Line width="65%" /></div>
      </>
    );
    if (variant === 'record-body') return <div className="standard-loading__record-body">{body}</div>;
    return (
      <div className="standard-loading__record">
        <div className="standard-loading__identity">
          <span className="standard-loading__avatar" />
          <span className="standard-loading__stack"><Line width="50%" tall /><Line width="70%" /></span>
        </div>
        <span className="standard-loading__stage" />
        {body}
      </div>
    );
  }
  return (
    <div className="standard-loading__form">
      {count.map((index) => (
        <div key={index} className="standard-loading__field"><Line width="30%" /><span className="standard-loading__box" /></div>
      ))}
      <span className="standard-loading__button" />
    </div>
  );
}

/** S2: shapes in the layout of the content, shown only after 300 ms, never a spinner over a blank page. */
export function LoadingShapes({ variant, label, delay = 300, rows }: LoadingShapesProps) {
  const language = useStandardLanguage();
  const shown = useDelayedFlag(true, delay);
  const count = rows ?? (variant === 'cards' ? 3 : 4);
  return (
    <div
      className={`standard-loading standard-loading--${variant}`}
      dir={standardDirection(language)}
      role="status"
      aria-busy="true"
      aria-live="polite"
      data-shown={shown || undefined}
    >
      {shown && (
        <>
          <span className="standard-visually-hidden">{label ?? TEXT[language].loading}</span>
          <div aria-hidden="true"><Shapes variant={variant} rows={count} /></div>
        </>
      )}
    </div>
  );
}

export interface FailedStateProps {
  /** What went wrong, what is safe, what to do (W4). */
  message: string;
  /**
   * Loads again. It must reject (throw) when loading fails again, so the banner says the retry failed; when it
   * resolves, the screen's status decides what shows next.
   */
  onRetry: () => void | Promise<void>;
  /** Raise it for each new failure (a count of failed loads), so the same message is announced again (D7). */
  attempt?: number;
}

/** S3: the failure banner in place of the content, with "إعادة المحاولة". */
export function FailedState({ message, onRetry, attempt = 1 }: FailedStateProps) {
  const language = useStandardLanguage();
  return (
    <div className="standard-state standard-state--failed" dir={standardDirection(language)}>
      <FailureBanner placement="in-place" message={message} attempt={attempt} onRetry={onRetry} />
    </div>
  );
}

export interface NoAccessStateProps {
  /**
   * Who can give access, by name and role ("ماجد (المدير)"). Leave out when the screen cannot know; the state then
   * says in general terms that the workspace manager gives access from the roles settings.
   */
  grantedBy?: string;
  /**
   * Sends an access request. Leave out when the product has no request service for this screen (rule 10): no
   * button is shown then. It must reject when the request was not sent.
   */
  onRequest?: () => void | Promise<void>;
  /** An open request already exists, so it shows as sent instead of offering the button again. */
  requested?: boolean;
  /** Replaces the default line "لا تملك صلاحية هنا". */
  message?: string;
}

/** S4: says who can give access and offers "اطلب الوصول" when a request service exists; never an error code. */
export function NoAccessState({ grantedBy, onRequest, requested: alreadyRequested = false, message }: NoAccessStateProps) {
  const language = useStandardLanguage();
  const text = TEXT[language];
  const [sent, setSent] = useState(false);
  const [failure, setFailure] = useState('');
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  const who = grantedBy?.trim() || undefined;
  const requested = alreadyRequested || sent;

  const request = async () => {
    if (!onRequest) return;
    setFailure('');
    try {
      await onRequest();
      if (mounted.current) setSent(true);
    } catch (reason) {
      if (mounted.current) setFailure(userFacingMessage(reason, text.requestFailed));
    }
  };

  return (
    <div className="standard-state standard-state--no-access" dir={standardDirection(language)}>
      <span className="standard-state__icon"><icons.lock /></span>
      <p className="standard-state__message">{message ?? text.noAccess}</p>
      <p className="standard-state__meta">{who ? `${text.grantedBy} ${who}` : text.generalGrant}</p>
      {requested
        ? <p className="standard-state__done" role="status">{text.requested(who)}</p>
        : onRequest && <Button onClick={request}>{text.request}</Button>}
      {failure && <p className="standard-state__failure" role="alert">{failure}</p>}
    </div>
  );
}

export type ScreenStatus = 'loading' | 'empty' | 'failed' | 'no-access' | 'ready';

export interface ScreenStateProps {
  status: ScreenStatus;
  loading: LoadingShapesProps;
  /** Leave out for a screen that is never empty; an 'empty' status then shows the content. */
  empty?: EmptyStateProps;
  failed: FailedStateProps;
  /**
   * Leave out where the route guard already handles access; a 'no-access' status then shows the general line
   * (the workspace manager gives access from the roles settings) and no request button.
   */
  noAccess?: NoAccessStateProps;
  children: ReactNode;
}

/**
 * Draws the right one of the five states (S1–S4 plus the content) so every screen draws all five with one piece.
 * Once the content has been shown it stays mounted while another state covers it, so what was typed is kept (S3).
 */
export function ScreenState({ status: requested, loading, empty, failed, noAccess, children }: ScreenStateProps) {
  const status: ScreenStatus = requested === 'empty' && !empty ? 'ready' : requested;
  const [wasReady, setWasReady] = useState(status === 'ready');
  useEffect(() => {
    if (status === 'ready') setWasReady(true);
  }, [status]);

  const state = status === 'loading' ? <LoadingShapes {...loading} />
    : status === 'empty' && empty ? <EmptyState {...empty} />
      : status === 'failed' ? <FailedState {...failed} />
        : status === 'no-access' ? <NoAccessState {...(noAccess ?? {})} />
          : null;

  return (
    <div className="standard-screen-state" data-status={status}>
      {state}
      {(status === 'ready' || wasReady) && <div className="standard-screen-state__content" hidden={status !== 'ready'}>{children}</div>}
    </div>
  );
}
