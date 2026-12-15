/** What the Market pages share: the language, links that keep the chosen client, the client a new row goes to, sources. */
import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { SelectField } from '@/components/ui/standard/SelectField';
import { ChoiceButtons, type ChoiceButtonsProps } from '@/components/ui/standard/ChoiceButtons';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { clientName, useMarketingClient } from '@/lib/marketingClients';
import { marketApi, type MarketSource } from '@/lib/marketWatch';

export function useText() {
  const language = useStandardLanguage();
  const ar = language === 'ar';
  const t = useCallback((a: string, e: string) => (ar ? a : e), [ar]);
  return { ar, t, language };
}

/** A Market link that keeps `?client=` and `?project=`, as every Marketing section link does. */
export function useMarketHref() {
  const { search } = useLocation();
  return useCallback((path: string) => `${path}${search}`, [search]);
}

export function BackLink({ to, label }: { to: string; label: string }) {
  const { ar } = useText();
  const href = useMarketHref();
  const Arrow = ar ? ArrowRight : ArrowLeft;
  return <Link className="standard-link mk-name mk-out" to={href(to)}><Arrow size={16} aria-hidden /> {label}</Link>;
}

/**
 * Which client a new competitor or opportunity belongs to: the chosen one, or, with «كل العملاء» and more than one
 * client, a picker (the company itself first). The database still checks the person may work for it.
 */
export function useNewRowClient() {
  const { clientId, clients } = useMarketingClient();
  const [picked, setPicked] = useState<string>('');
  const usable = clients.filter((c) => c.status === 'active');
  const value = clientId ?? (picked || usable[0]?.id || '');
  return { value, setPicked, choose: !clientId && usable.length > 1, clients: usable };
}

export function ClientChoice({ state }: { state: ReturnType<typeof useNewRowClient> }) {
  const { ar, t } = useText();
  if (!state.choose) return null;
  return (
    <SelectField label={t('العميل', 'Client')} value={state.value} onChange={state.setPicked}
      options={state.clients.map((c) => ({ value: c.id, label: clientName(c, ar) }))} />
  );
}

let sourcesCache: MarketSource[] | null = null;

/** The lawful sources, read once per visit (product reference list; the same for every company). */
export function useSources() {
  const [sources, setSources] = useState<MarketSource[] | null>(sourcesCache);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    marketApi.sources().then((s) => { sourcesCache = s; setSources(s); }).catch(() => setFailed(true));
  }, []);
  useEffect(() => { if (!sourcesCache) load(); }, [load]);
  return { sources, failed, retry: load };
}

export function sourceName(sources: MarketSource[] | null, key: string, ar: boolean) {
  const s = sources?.find((x) => x.key === key);
  return s ? (ar ? s.name_ar : s.name_en) : key;
}

/** A page that could not be read because the person may not: the database's refusal, not a failure. */
export function isNoAccess(error: unknown) {
  const message = error && typeof error === 'object' && 'message' in error ? String((error as { message: unknown }).message) : '';
  return /^access_denied:|^mkt_client_denied:/.test(message.trim());
}

/** Choice buttons with their question shown above them (P7.7); ChoiceButtons alone names the group for screen readers only. */
export function LabelledChoice(props: ChoiceButtonsProps) {
  return (
    <div className="mk-choice">
      <p className="mk-choice__label" aria-hidden="true">{props.label}</p>
      <ChoiceButtons {...props} />
    </div>
  );
}
