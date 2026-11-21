import { Button } from '@/components/ui/standard/Button';
import { TextField } from '@/components/ui/standard/Field';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { LoadingShapes } from '@/components/ui/standard/States';
import { serviceOn } from '@/lib/services';
import { customerStandardStyle, useCustomerTheme, useCustomerFence, customerReadFailure, customerActionFailure } from '../public/CustomerStandard';
import { useEffect, useMemo, useRef, useState, lazy, Suspense, type CSSProperties } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Download,
  Eye,
  Loader2,
  Lock,
  Sparkles,
} from 'lucide-react';
import { fetchSharedFile, fetchSharedFileDownload } from '@/lib/files/client';
import type { SharedFileResponse } from '@/types';
import { useAppStore } from '@/stores/appStore';
import { formatBytes, kindIcon, kindLabel } from '@/lib/files/format';
import { companyLogoUrl, useCompanyProfile } from '@/lib/companyProfile/client';
import { companyDisplayName, companyWebsiteLabel } from '@/lib/companyProfile/format';

// In-app PDF viewer (pdf.js), lazy so its worker only loads when a shared PDF is
// opened. Renders to canvas — scrolls the whole document on every device
// (mobile included), unlike the browser's <iframe> plugin.
const PdfViewer = lazy(() => import('@/components/ui/PdfViewer'));

function SharePdf({ url, isAr }: { url: string; isAr: boolean }) {
  return (
    <div className="p-3 lg:p-4">
      <div className="w-full h-[75vh] rounded-2xl overflow-hidden border border-sand/40">
        <Suspense fallback={(
          <div className="flex items-center justify-center gap-2 text-charcoal/50 text-sm h-full">
            <Loader2 size={18} className="animate-spin" /> {isAr ? 'جارٍ تحميل عارض PDF…' : 'Loading PDF viewer…'}
          </div>
        )}>
          <PdfViewer url={url} isAr={isAr} />
        </Suspense>
      </div>
    </div>
  );
}

/**
 * /share/:token — the page external customers land on.
 *
 * Design intent: this surface belongs to the company sharing the file. Its name,
 * logo and colour come from the company profile, the layout is generous, and the
 * file is shown beautifully whatever its mime.
 *
 * No AppLayout wrapper — the page paints its own full-bleed canvas with the
 * company's logo as a watermark, a hero header and a footer.
 */
export interface PublicShareApi { view: typeof fetchSharedFile; download: typeof fetchSharedFileDownload }
const liveApi: PublicShareApi = { view: fetchSharedFile, download: fetchSharedFileDownload };
export default function PublicShareFilePage({ api = liveApi }: { api?: PublicShareApi } = {}) {
  const { token = '' } = useParams<{ token: string }>();
  return <ShareForToken key={token} token={token} api={api} />;
}
function ShareForToken({ token, api }: { token: string; api: PublicShareApi }) {
  const { t } = useTranslation();
  const isAr = useAppStore((s) => s.language === 'ar');
  const company = useCompanyProfile(), current = useCustomerFence(token);
  useCustomerTheme(company);
  type Phase = 'loading' | 'password' | 'ready' | 'not-found' | 'error';
  const [phase, setPhase] = useState<Phase>('loading');
  const [data, setData] = useState<SharedFileResponse | null>(null);
  const [password, setPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  const [submittingPassword, setSubmittingPassword] = useState(false), [downloading, setDownloading] = useState(false), [downloadAttempt, setDownloadAttempt] = useState(0);
  const request = useRef(0), operation = useRef<'password' | 'download' | null>(null), unlockedPassword = useRef<string>();
  // Sync <html dir> to the user's language preference so the page is RTL-aware
  // even though it sits outside AppLayout.
  useEffect(() => {
    document.documentElement.dir = isAr ? 'rtl' : 'ltr';
    document.documentElement.lang = isAr ? 'ar' : 'en';
  }, [isAr]);

  const load = async () => {
    if (!token) { setPhase('not-found'); return true; }
    const id = ++request.current;
    if (!data) setPhase('loading');
    try {
      if (!serviceOn('/api/share/view')) throw new Error('share_unavailable');
      const response = await api.view(token);
      if (!current() || request.current !== id) return false;
      setData(response); setPhase(response.requires_password ? 'password' : 'ready'); setReadError(null); return true;
    } catch (reason) {
      if (!current() || request.current !== id) return false;
      const message = reason instanceof Error ? reason.message : '';
      if (/^(?:HTTP 404|share_not_found|invalid_token|expired_token|not_found)$/i.test(message)) { setData(null); setPhase('not-found'); setReadError(null); }
      else { if (!data) setPhase('error'); setReadError(customerReadFailure(isAr)); setAttempt((value) => value + 1); }
      return false;
    }
  };
  useEffect(() => { void load(); return () => { request.current += 1; unlockedPassword.current = undefined; }; }, [token]);
  const submitPassword = async () => {
    if (!current() || !token || !password || operation.current || phase !== 'password') return;
    operation.current = 'password'; setSubmittingPassword(true); setPasswordError(null);
    const submitted = password;
    try {
      const response = await api.view(token, submitted);
      if (!current()) return;
      if (response.requires_password) setPasswordError(t('files.share.password_wrong'));
      else { unlockedPassword.current = submitted; setData(response); setPhase('ready'); }
    } catch { if (current()) setPasswordError(customerActionFailure(isAr)); }
    finally { operation.current = null; if (current()) setSubmittingPassword(false); }
  };
  const onDownload = async () => {
    if (!current() || !token || !data?.allow_download || operation.current) return false;
    operation.current = 'download'; setDownloading(true); setPasswordError(null);
    try {
      // The unlocked response no longer requires a password; retain its accepted password in memory for download.
      if (!serviceOn('/api/share/download')) throw new Error('download_unavailable');
      const { url } = await api.download(token, unlockedPassword.current);
      if (current()) { window.location.href = url; return true; } return false;
    } catch { if (current()) { setPasswordError(customerActionFailure(isAr)); setDownloadAttempt((value) => value + 1); } return false; }
    finally { operation.current = null; if (current()) setDownloading(false); }
  };

  return (
    <div
      className="customer-standard min-h-screen relative overflow-hidden"
      style={{
        ...customerStandardStyle(company),
        background: 'radial-gradient(ellipse at top, #FFFFFF 0%, #F9FAFB 60%, #F3F4F6 100%)',
      } as CSSProperties}
    >
      {/* The company's logo as a quiet watermark, when it has one. */}
      <WatermarkSignature />

      <div className="relative z-10 flex flex-col min-h-screen">
        <BrandHeader />

        <main className="flex-1 flex items-center justify-center px-4 py-6">
          {phase === 'loading' && <><h1 className="standard-visually-hidden">{t('files.actions.preview')}</h1><LoadingState /></>}
          {readError && <div className="customer-panel max-w-md">{!data && <h1>{t('files.actions.preview')}</h1>}<FailureBanner placement="in-place" message={readError} attempt={attempt} onRetry={async () => { if (!await load()) throw new Error('share_read_refused'); }} /></div>}
          {phase === 'not-found' && <NotFoundState />}
          {phase === 'password' && (
            <PasswordGate
              password={password}
              error={passwordError}
              submitting={submittingPassword}
              onChange={setPassword}
              onSubmit={submitPassword}
            />
          )}
          {phase === 'ready' && data && data.url && (
            <ReadyState data={data} onDownload={onDownload} isAr={isAr} downloading={downloading} error={passwordError} attempt={downloadAttempt} />
          )}
        </main>

        <BrandFooter />
      </div>
    </div>
  );
}

// ─── Sub-components ────────────────────────────────────────────────────

function BrandHeader() {
  const { t } = useTranslation();
  const isAr = useAppStore((s) => s.language === 'ar');
  const company = useCompanyProfile();
  const name = companyDisplayName(company, isAr ? 'ar' : 'en');
  const logo = companyLogoUrl(company);
  return (
    <header className="px-6 lg:px-10 pt-8 pb-4">
      <div className="max-w-6xl mx-auto flex items-center justify-between flex-wrap gap-4">
        <div className="flex items-center gap-4">
          {logo && (
            <div className="w-14 h-14 rounded-2xl bg-white shadow-md shadow-chocolate/10 p-2 flex items-center justify-center">
              <img src={logo} alt={name} className="w-full h-full object-contain" />
            </div>
          )}
          {name && (
            <div>
              <div className="text-xl font-bold text-chocolate">{name}</div>
              <div className="text-xs text-chocolate/60 tracking-wider uppercase font-bold mt-0.5">
                {t('files.share.shared_by', { company: name })}
              </div>
            </div>
          )}
        </div>
        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/50 backdrop-blur-xs border border-sand/40 text-xs font-bold text-chocolate/70">
          <Sparkles size={12} className="text-copper" />
          {t('files.share.viewing')}
        </div>
      </div>
    </header>
  );
}

function BrandFooter() {
  const isAr = useAppStore((s) => s.language === 'ar');
  const company = useCompanyProfile();
  const line = [companyDisplayName(company, isAr ? 'ar' : 'en'), companyWebsiteLabel(company)].filter(Boolean).join(' · ');
  if (!line) return null;
  return (
    <footer className="px-6 lg:px-10 pb-6 pt-4">
      <div className="max-w-6xl mx-auto flex items-center justify-center">
        <div className="inline-flex items-center gap-3 px-4 py-2 rounded-full bg-white/40 backdrop-blur-xs border border-sand/30 text-xs text-chocolate/60">
          <span className="font-bold tracking-wide">{line}</span>
        </div>
      </div>
    </footer>
  );
}

function WatermarkSignature() {
  const logo = companyLogoUrl(useCompanyProfile());
  if (!logo) return null;
  return (
    <>
      <img
        src={logo}
        alt=""
        aria-hidden="true"
        className="absolute -bottom-12 -inset-e-12 w-80 h-80 object-contain opacity-[0.04] pointer-events-none select-none"
      />
      <img
        src={logo}
        alt=""
        aria-hidden="true"
        className="absolute -top-20 -inset-s-20 w-72 h-72 object-contain opacity-[0.03] pointer-events-none select-none"
      />
    </>
  );
}

function LoadingState() { return <LoadingShapes variant="cards" />; }

function NotFoundState() {
  const { t } = useTranslation();
  return (
    <div className="bg-white rounded-3xl shadow-2xl shadow-chocolate/10 p-10 max-w-md w-full mx-auto text-center border border-sand/30">
      <div className="w-16 h-16 rounded-2xl bg-amber-50 mx-auto mb-5 flex items-center justify-center">
        <AlertTriangle size={32} className="text-amber-600" />
      </div>
      <h1 className="text-xl font-bold text-chocolate mb-2">
        {t('files.share.not_found')}
      </h1>
      <p className="text-charcoal/60 text-sm">{t('files.share.not_found_subtitle')}</p>
    </div>
  );
}

interface PWProps {
  password: string;
  error: string | null;
  submitting: boolean;
  onChange: (v: string) => void;
  onSubmit: () => void;
}
function PasswordGate({ password, error, submitting, onChange, onSubmit }: PWProps) {
  const { t } = useTranslation();
  return (
    <div className="bg-white rounded-3xl shadow-2xl shadow-chocolate/10 p-10 max-w-md w-full mx-auto text-center border border-sand/30">
      <div className="w-20 h-20 rounded-3xl mx-auto mb-5 flex items-center justify-center bg-linear-to-br from-copper/15 to-terracotta/10 ring-1 ring-copper/20">
        <Lock size={36} className="text-copper" />
      </div>
      <h1 className="text-xl font-bold text-chocolate mb-2">
        {t('files.share.password_required')}
      </h1>
      <p className="text-charcoal/60 text-sm mb-6">{t('files.share.password_locked')}</p>
      <form onSubmit={(event) => { event.preventDefault(); onSubmit(); }} className="grid gap-4">
        <TextField label={t('files.share.password_required')} type="password" inputRef={(node) => { if (node && !submitting) node.focus(); }} autoComplete="current-password" value={password} disabled={submitting} error={error ?? undefined} onChange={onChange} />
        <div className="customer-controls"><Button type="submit" fullWidth busy={submitting} disabled={submitting || password.length === 0}>{t('files.share.unlock')}</Button></div>
      </form>
    </div>
  );
}

interface ReadyProps {
  data: SharedFileResponse;
  onDownload: () => Promise<boolean>;
  isAr: boolean; downloading: boolean; error: string | null; attempt: number;
}
function ReadyState({ data, onDownload, isAr, downloading, error, attempt }: ReadyProps) {
  const { t } = useTranslation();
  const Icon = useMemo(() => kindIcon[data.kind ?? 'other'], [data.kind]);
  const sizeText = data.size_bytes !== undefined ? formatBytes(data.size_bytes, isAr) : '';
  const kindText = data.kind ? kindLabel(data.kind, isAr) : '';

  return (
    <div className="w-full max-w-5xl">
      {error && <FailureBanner placement="in-place" message={error} attempt={attempt} onRetry={async () => { if (!await onDownload()) throw new Error(customerActionFailure(isAr)); }} />}
      {/* File header card */}
      <div className="bg-white rounded-3xl shadow-2xl shadow-chocolate/10 border border-sand/30 overflow-hidden">
        {/* Metadata strip */}
        <div className="customer-share-metadata flex items-center justify-between gap-4 px-6 py-5 border-b border-sand/30 bg-linear-to-r from-cream/40 to-transparent">
          <div className="flex items-center gap-4 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-copper/10 flex items-center justify-center shrink-0">
              <Icon size={24} className="text-copper" />
            </div>
            <div className="min-w-0">
              <h1
                className="font-bold text-chocolate break-words"
              >
                {data.original_name}
              </h1>
              <div className="flex items-center gap-2 text-xs text-charcoal/50 mt-1">
                <span className="px-2 py-0.5 rounded-md bg-charcoal/5 font-bold">{kindText}</span>
                <span>•</span>
                <span>{sizeText}</span>
              </div>
            </div>
          </div>
          {data.allow_download && (
            <div className="customer-controls"><Button onClick={onDownload} busy={downloading} disabled={downloading} icon={<Download size={20} />}>{t('files.actions.download')}</Button></div>
          )}
        </div>

        {/* Preview area */}
        <div className="bg-cream/30">
          <SharePreviewBody data={data} />
        </div>
      </div>

      {/* Trust badge below the card */}
      <div className="mt-5 flex items-center justify-center">
        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/50 backdrop-blur-xs border border-sand/30 text-xs text-chocolate/60">
          <Eye size={12} className="text-copper" />
          <span className="font-bold">
            {isAr ? 'مشاركة آمنة' : 'Secure share'}
          </span>
        </div>
      </div>
    </div>
  );
}

function SharePreviewBody({ data }: { data: SharedFileResponse }) {
  const { t } = useTranslation();
  const isAr = useAppStore((s) => s.language === 'ar');
  if (!data.url) return null;
  const mime = (data.mime_type ?? '').toLowerCase();
  const kind = data.kind ?? 'other';

  if (kind === 'image' || mime.startsWith('image/')) {
    return (
      <div className="flex items-center justify-center p-6 lg:p-8">
        <img
          src={data.url}
          alt={data.original_name ?? ''}
          className="max-w-full max-h-[70vh] object-contain rounded-2xl shadow-xl shadow-chocolate/10"
        />
      </div>
    );
  }
  if (kind === 'pdf' || mime === 'application/pdf') {
    return <SharePdf url={data.url} isAr={isAr} />;
  }
  if (kind === 'video' || mime.startsWith('video/')) {
    return (
      <div className="flex items-center justify-center p-6 lg:p-8">
        <video
          src={data.url}
          controls
          autoPlay
          className="max-w-full max-h-[70vh] rounded-2xl shadow-xl shadow-chocolate/10 bg-black"
        />
      </div>
    );
  }
  if (kind === 'audio' || mime.startsWith('audio/')) {
    const Icon = kindIcon.audio;
    return (
      <div className="flex flex-col items-center justify-center p-10 gap-5">
        <div className="w-28 h-28 rounded-3xl bg-linear-to-br from-purple-500/15 to-copper/10 ring-1 ring-purple-500/20 flex items-center justify-center">
          <Icon size={56} className="text-purple-600" />
        </div>
        <audio src={data.url} controls autoPlay className="w-full max-w-md" />
      </div>
    );
  }
  // Office documents with a cached PDF conversion → render inline exactly
  // like a native PDF. (The server only sends preview_url when the converted
  // artifact exists; cold-cache viewers fall through to the card below while
  // the warm-up conversion runs for the next visit.)
  if (data.preview_url) {
    return <SharePdf url={data.preview_url} isAr={isAr} />;
  }
  // document / archive / other → big card
  const Icon = kindIcon[kind];
  return (
    <div className="flex flex-col items-center justify-center p-12 text-center gap-4">
      <div className="w-28 h-28 rounded-3xl bg-linear-to-br from-copper/15 to-terracotta/10 ring-1 ring-copper/20 flex items-center justify-center">
        <Icon size={56} className="text-copper" />
      </div>
      <p className="text-charcoal/70 text-sm max-w-sm">
        {data.allow_download
          ? t('files.actions.download')
          : t('files.actions.preview')}
      </p>
    </div>
  );
}
