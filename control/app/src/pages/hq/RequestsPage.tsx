// Website meeting requests: counted filters and a responsive list linked to each request's own address.
import { Inbox, RefreshCw } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { loadWebsiteRequests, type HqSource, type HqWebsiteRequest, type WebsiteRequestFilter, type WebsiteRequestStatus } from '../../data/hq';
import { useHqText } from '../../hqI18n';
import { formatNumber, type Language } from '../../i18n';
import { HqLink, type Navigate } from './routes';
import { Choices, Empty, Loaded, PageTitle, card, dangerStyle, neutralStyle, quietButton, quietTextStyle, successStyle, useLoad, type Tone } from './ui';

const filters: WebsiteRequestFilter[] = ['new', 'contacted', 'meeting_set', 'closed', 'spam', 'all'];

export default function RequestsPage({ source, navigate, filter = 'new', focusRequestId, deleted = false }: {
  source: HqSource; navigate: Navigate; filter?: WebsiteRequestFilter; focusRequestId?: string | null; deleted?: boolean;
}) {
  const { t, language } = useHqText();
  const [state, reload] = useLoad(() => loadWebsiteRequests(source, filter), [source, filter]);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const deletedRef = useRef<HTMLParagraphElement>(null);
  const links = useRef(new Map<string, HTMLAnchorElement>());

  function setLink(id: string, view: 'table' | 'card', node: HTMLAnchorElement | null) {
    const key = `${id}:${view}`;
    if (node) links.current.set(key, node); else links.current.delete(key);
  }

  useEffect(() => {
    if (deleted) {
      deletedRef.current?.focus();
      return;
    }
    if (!focusRequestId || state.kind !== 'ready') return;
    const candidates = (['table', 'card'] as const).map((view) => links.current.get(`${focusRequestId}:${view}`)).filter((node): node is HTMLAnchorElement => Boolean(node));
    const target = candidates.find((node) => node.getClientRects().length > 0) ?? candidates[0];
    if (target) target.focus(); else headingRef.current?.focus();
  }, [deleted, focusRequestId, state.kind]);

  const countLabel = (value: WebsiteRequestFilter) => value === 'all' ? t('requestAll') : t(`requestStatus.${value}` as const);
  return (
    <>
      <PageTitle
        titleRef={(node) => { headingRef.current = node; }}
        title={t('requestsTitle')}
        hint={t('requestsHint')}
        actions={<button type="button" className={quietButton} disabled={state.kind === 'loading'} onClick={reload}><RefreshCw aria-hidden="true" className="text-brand-copper" size={20} strokeWidth={2} />{t('refresh')}</button>}
      />
      {deleted && <p ref={deletedRef} tabIndex={-1} role="status" className="mt-4 rounded-xl px-4 py-3 text-base leading-7 outline-none" style={successStyle}>{t('requestDeleted')}</p>}
      <div className="mt-4">
        <Choices
          label={t('status')}
          value={filter}
          disabled={state.kind === 'loading'}
          onChange={(status) => navigate({ name: 'requests', status })}
          options={filters.map((value) => ({
            value,
            label: state.kind === 'ready'
              ? `${countLabel(value)} ${formatNumber(value === 'all' ? Object.values(state.data.counts).reduce((sum, count) => sum + count, 0) : state.data.counts[value], language)}`
              : countLabel(value),
          }))}
        />
      </div>
      <p className="mt-3 text-base leading-7" style={quietTextStyle}>{t('requestsPurgeHint')}</p>
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {state.kind === 'ready' ? `${t('requestResults')}: ${formatNumber(state.data.items.length, language)}` : ''}
      </p>
      <div className="mt-6">
        <Loaded state={state} onRetry={reload}>
          {(result) => result.items.length === 0 ? (
            <Empty title={t('requestsNone')} hint={t('requestsNoneHint')} icon={<Inbox aria-hidden="true" className="mx-auto text-brand-copper" size={24} strokeWidth={2} />} />
          ) : (
            <RequestList requests={result.items} language={language} filter={filter} navigate={navigate} setLink={setLink} />
          )}
        </Loaded>
      </div>
    </>
  );
}

export function formatRequestDate(value: string, language: Language): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(language === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-US-u-ca-gregory-nu-latn', {
    timeZone: 'Asia/Riyadh', dateStyle: 'medium', timeStyle: 'short',
  }).format(date);
}

function statusTone(status: WebsiteRequestStatus): Tone {
  if (status === 'meeting_set' || status === 'closed') return 'success';
  if (status === 'spam') return 'danger';
  return 'neutral';
}

function RequestList({ requests, language, filter, navigate, setLink }: {
  requests: HqWebsiteRequest[]; language: Language; filter: WebsiteRequestFilter; navigate: Navigate;
  setLink: (id: string, view: 'table' | 'card', node: HTMLAnchorElement | null) => void;
}) {
  const { t } = useHqText();
  const departments = (request: HqWebsiteRequest) => request.departments.map((value) => t(`requestDepartment.${value}` as const)).join(language === 'ar' ? '، ' : ', ') || '—';
  const openClass = 'inline-flex min-h-11 items-center text-start font-bold text-brand-shade underline decoration-brand-copper underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-earth';
  const link = (request: HqWebsiteRequest, view: 'table' | 'card', className = '') => (
    <HqLink
      to={{ name: 'request', id: request.id, from: filter }}
      navigate={navigate}
      linkRef={(node) => setLink(request.id, view, node)}
      className={`${openClass} ${className}`}
    >
      <bdi>{request.name}</bdi>
    </HqLink>
  );
  return (
    <>
      <div className={`${card} max-lg:hidden`}>
        <table className="w-full table-fixed border-collapse text-start">
          <thead className="bg-brand-sand text-sm text-brand-earth">
            <tr>
              <th scope="col" className="w-[7%] px-3 py-3 text-start font-bold">{t('requestNumber')}</th>
              <th scope="col" className="w-[19%] px-3 py-3 text-start font-bold">{t('received')}</th>
              <th scope="col" className="w-[16%] px-3 py-3 text-start font-bold">{t('requestName')}</th>
              <th scope="col" className="w-[12%] px-3 py-3 text-start font-bold">{t('status')}</th>
              <th scope="col" className="w-[15%] px-3 py-3 text-start font-bold">{t('requestCompany')}</th>
              <th scope="col" className="w-[14%] px-3 py-3 text-start font-bold">{t('requestProjects')}</th>
              <th scope="col" className="px-3 py-3 text-start font-bold">{t('requestDepartments')}</th>
            </tr>
          </thead>
          <tbody>
            {requests.map((request) => (
              <tr key={request.id} className="border-t border-brand-earth/10 text-base align-top">
                <td className="break-words px-3 py-4"><bdi>{`#${formatNumber(request.number, language)}`}</bdi></td>
                <td className="break-words px-3 py-4"><time dateTime={request.receivedAt}><bdi>{formatRequestDate(request.receivedAt, language)}</bdi></time></td>
                <td className="break-words px-3 py-4">{link(request, 'table')}</td>
                <td className="px-3 py-4"><ChipStatus status={request.status} /></td>
                <td className="break-words px-3 py-4"><bdi>{request.company}</bdi></td>
                <td className="break-words px-3 py-4">{t(`requestProjects.${request.projects}` as const)}</td>
                <td className="break-words px-3 py-4"><bdi>{departments(request)}</bdi></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-4 lg:hidden">
        {requests.map((request) => (
          <li key={request.id} className={`${card} min-w-0 p-4`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              {link(request, 'card', 'min-w-0 break-words text-lg')}
              <ChipStatus status={request.status} />
            </div>
            <dl className="mt-3 space-y-3 text-base">
              <Fact label={t('requestNumber')}><bdi>{`#${formatNumber(request.number, language)}`}</bdi></Fact>
              <Fact label={t('received')}><time dateTime={request.receivedAt}><bdi>{formatRequestDate(request.receivedAt, language)}</bdi></time></Fact>
              <Fact label={t('requestCompany')}><bdi>{request.company}</bdi></Fact>
              <Fact label={t('requestRole')}><bdi>{request.role ?? '—'}</bdi></Fact>
              <Fact label={t('requestProjects')}>{t(`requestProjects.${request.projects}` as const)}</Fact>
              <Fact label={t('requestDepartments')}><bdi>{departments(request)}</bdi></Fact>
            </dl>
          </li>
        ))}
      </ul>
    </>
  );
}

function ChipStatus({ status }: { status: WebsiteRequestStatus }) {
  const { t } = useHqText();
  return <span className={`inline-flex min-h-7 items-center whitespace-nowrap rounded-full px-3 text-sm font-bold ${statusTone(status) === 'neutral' ? 'bg-brand-sand text-brand-earth' : ''}`} style={statusTone(status) === 'success' ? successStyle : statusTone(status) === 'danger' ? dangerStyle : neutralStyle}><span>{t(`requestStatus.${status}` as const)}</span></span>;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-start justify-between gap-4 border-t border-brand-earth/10 pt-3">
      <dt className="shrink-0 text-brand-earth">{label}</dt>
      <dd className="min-w-0 break-words text-end">{children}</dd>
    </div>
  );
}
