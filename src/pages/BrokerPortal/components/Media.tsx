import { LoadingShapes } from '@/components/ui/standard/States';
import { Overlay } from '@/components/ui/standard/Overlay';
import { Button } from '@/components/ui/standard/Button';
/**
 * Media building blocks for the broker page: image grid + full-screen
 * lightbox, video tiles (CRM files, hosted mp4s, YouTube), and document rows
 * with an in-page PDF viewer.
 */

import { lazy, Suspense, useState } from 'react';
import { ChevronLeft, ChevronRight, Copy, Download, ExternalLink, FileText, Film, Play, Mic, Music, VolumeX } from 'lucide-react';
import { copyText, copyImageToClipboard } from '../lib/clipboard';
import BrokerActionButton from './BrokerActionButton';
export { copyText, copyImageToClipboard } from '../lib/clipboard';
import type { HostedVideo, PortalFile, VideoAudio } from '../lib/api';
import { fmtBytes, fmtDuration, makeT } from '../lib/i18n';

const PdfViewer = lazy(() => import('@/components/ui/PdfViewer'));

// ── Clipboard ──────────────────────────────────────────────────────────────

// ── Lightbox ───────────────────────────────────────────────────────────────

export interface LightboxItem {
  id: string;
  src: string;
  kind: 'image' | 'video';
  caption?: string;
  download?: string | null;
  transcript?: string | null;
  postCaption?: string | null;
}

export function Lightbox({ items, index, onIndex, onClose, isAr }: {
  items: LightboxItem[]; index: number; onIndex: (i: number) => void; onClose: () => void; isAr: boolean;
}) {
  const t = makeT(isAr), item = items[index];
  const go = (delta: number) => { if (items.length > 1) onIndex((index + delta + items.length) % items.length); };
  if (!item) return null;
  return <Overlay open size="wide" title={item.caption || `${index + 1} / ${items.length}`} onClose={onClose}>
    <section className="customer-standard space-y-4" onKeyDown={(event) => {
      if (event.key === 'ArrowRight') { event.preventDefault(); go(isAr ? -1 : 1); }
      if (event.key === 'ArrowLeft') { event.preventDefault(); go(isAr ? 1 : -1); }
    }}>
      <p>{index + 1} / {items.length}</p>
      <div className="customer-controls">
        {items.length > 1 && <><Button tone="secondary" aria-label={t('prev')} onClick={() => go(-1)}>{isAr ? <ChevronRight size={22} /> : <ChevronLeft size={22} />}{t('prev')}</Button>
          <Button tone="secondary" aria-label={t('next')} onClick={() => go(1)}>{isAr ? <ChevronLeft size={22} /> : <ChevronRight size={22} />}{t('next')}</Button></>}
        {item.kind === 'image' && <BrokerActionButton scope={`${item.id}:${item.src}`} action={(current) => copyImageToClipboard(item.src, item.download ?? null, isAr, current)} failure={t('copyUnsupported')} success={t('imageCopied')}><Copy size={20} />{t('copyImage')}</BrokerActionButton>}
        {item.download && <a className="inline-flex items-center gap-2" href={item.download}><Download size={16} />{t('download')}</a>}
      </div>
      <div className="customer-media-canvas">
        {item.kind === 'image' ? <img src={item.src} alt={item.caption ?? ''} /> : <video key={item.src} src={item.src} controls autoPlay playsInline />}
      </div>
      {item.kind === 'video' && (item.transcript || item.postCaption) && <div className="grid gap-4 sm:grid-cols-2">
        {([['transcript', item.transcript, 'copyTranscript'], ['postCaption', item.postCaption, 'copyCaption']] as const).filter(([, text]) => !!text).map(([label, text, copyLabel]) => <section className="customer-panel" key={label}>
          <h2>{t(label)}</h2><BrokerActionButton scope={text ?? ''} action={(current) => copyText(text ?? '', t('copied'), t('copyFailed'), current)} failure={t('copyFailed')} success={t('copied')}><Copy size={20} />{t(copyLabel)}</BrokerActionButton><p className="whitespace-pre-wrap">{text}</p>
        </section>)}
      </div>}
    </section>
  </Overlay>;
}

export function fileToLightbox(f: PortalFile): LightboxItem {
  return {
    id: f.id,
    src: f.url,
    kind: f.kind === 'video' ? 'video' : 'image',
    caption: f.name,
    download: f.download,
    transcript: f.transcript,
    postCaption: f.caption ?? null,
  };
}

// ── Grids ──────────────────────────────────────────────────────────────────

export function EmptySection({ isAr }: { isAr: boolean }) {
  const t = makeT(isAr);
  return (
    <div className="rounded-2xl border border-dashed border-sand bg-white/60 py-14 text-center text-charcoal/50 text-sm">
      {t('nothingHere')}
    </div>
  );
}

/** Mixed image + video grid (photos, marketing library). Opens a lightbox. */
/** Always-visible (touch) / hover (desktop) copy + download buttons on a tile. */
function TileActions({ f, isAr }: { f: PortalFile; isAr: boolean }) {
  const t = makeT(isAr);
  const btn = 'inline-flex items-center justify-center gap-2 rounded-lg border border-sand px-3 text-charcoal';
  return (
    <div className="customer-tile-actions">
      {f.kind === 'image' && (
        <BrokerActionButton scope={`${f.id}:${f.url}`} label={t('copyImage')} action={(current) => copyImageToClipboard(f.url, f.download, isAr, current)} failure={t('copyUnsupported')} success={t('imageCopied')}><Copy size={20} /></BrokerActionButton>
      )}
      {f.download && (
        <a href={f.download} aria-label={t('download')} title={t('download')} className={btn}>
          <Download size={15} />
        </a>
      )}
    </div>
  );
}

export function MediaGrid({ files, isAr, square = true }: { files: PortalFile[]; isAr: boolean; square?: boolean }) {
  const t = makeT(isAr);
  const [open, setOpen] = useState<number | null>(null);
  const items = files.map(fileToLightbox);
  if (files.length === 0) return <EmptySection isAr={isAr} />;
  return (
    <>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
        {files.map((f, i) => (
          <div
            key={f.id}
            className="group min-w-0 rounded-xl bg-white border border-sand/40"
          >
            <div className={`customer-tile-frame relative overflow-hidden rounded-t-xl ${square ? 'aspect-square' : 'aspect-4/3'}`}>
            <button type="button" onClick={() => setOpen(i)} className="absolute inset-0 w-full h-full" aria-label={f.name || t('open')}>
            {f.kind === 'video' ? (
              <>
                <video src={`${f.url}#t=0.5`} preload="metadata" muted playsInline className="w-full h-full object-cover" />
                <span className="absolute inset-0 flex items-center justify-center">
                  <span className="w-12 h-12 rounded-full bg-black/55 text-white flex items-center justify-center group-hover:scale-110 transition">
                    <Play size={20} className="ms-0.5" />
                  </span>
                </span>
                {fmtDuration(f.duration_seconds) && (
                  <span className="absolute top-2 inset-e-2 text-[11px] px-1.5 py-0.5 rounded-sm bg-black/60 text-white">
                    {fmtDuration(f.duration_seconds)}
                  </span>
                )}
                <AudioBadge audio={f.audio ?? null} isAr={isAr} className="absolute top-2 inset-s-2" />
              </>
            ) : (
              <img
                src={f.thumb ?? f.url}
                alt={f.name}
                loading="lazy"
                className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                onError={(e) => {
                  // Thumbnail transform unavailable → fall back to the original once.
                  const img = e.currentTarget;
                  if (img.src !== f.url) img.src = f.url;
                }}
              />
            )}
            </button>
            </div>
            <TileActions f={f} isAr={isAr} />
          </div>
        ))}
      </div>
      {open != null && (
        <Lightbox items={items} index={open} onIndex={setOpen} onClose={() => setOpen(null)} isAr={isAr} />
      )}
    </>
  );
}

// ── Videos ─────────────────────────────────────────────────────────────────

function YouTubeTile({ v, isAr }: { v: HostedVideo; isAr: boolean }) {
  const [playing, setPlaying] = useState(false);
  const t = makeT(isAr);
  return (
    <div className="relative aspect-video rounded-xl overflow-hidden bg-black border border-sand/40">
      {playing ? (
        <iframe
          src={`https://www.youtube-nocookie.com/embed/${v.youtube_id}?autoplay=1&rel=0`}
          title="YouTube"
          allow="autoplay; encrypted-media; picture-in-picture"
          allowFullScreen
          className="w-full h-full"
        />
      ) : (
        <button type="button" onClick={() => setPlaying(true)} className="group w-full h-full" aria-label={t('play')}>
          <img src={`https://i.ytimg.com/vi/${v.youtube_id}/hqdefault.jpg`} alt="" loading="lazy" className="w-full h-full object-cover opacity-90" />
          <span className="absolute inset-0 flex items-center justify-center">
            <span className="w-14 h-14 rounded-full bg-red-600 text-white flex items-center justify-center shadow-lg group-hover:scale-110 transition">
              <Play size={22} className="ms-0.5" fill="currentColor" />
            </span>
          </span>
        </button>
      )}
    </div>
  );
}

export function VideosSection({ files, hosted, isAr }: { files: PortalFile[]; hosted: HostedVideo[]; isAr: boolean }) {
  const t = makeT(isAr);
  const youtube = hosted.filter((v) => v.kind === 'youtube' && v.youtube_id);
  const direct = hosted.filter((v) => v.kind === 'direct');
  const links = hosted.filter((v) => v.kind === 'link');
  if (files.length + hosted.length === 0) return <EmptySection isAr={isAr} />;
  return (
    <div className="space-y-6">
      {youtube.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {youtube.map((v) => <YouTubeTile key={v.url} v={v} isAr={isAr} />)}
        </div>
      )}
      {(files.length > 0 || direct.length > 0) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 items-start">
          {files.map((f) => (
            <div key={f.id} className="rounded-xl overflow-hidden bg-black border border-sand/40">
              <video src={f.url} controls preload="metadata" playsInline className="w-full aspect-video bg-black" />
              <div className="flex items-center justify-between gap-2 px-3 py-2 bg-white text-xs text-charcoal">
                <span className="truncate">{f.name}</span>
                {f.download && (
                  <a href={f.download} className="inline-flex items-center gap-1 text-copper font-bold shrink-0">
                    <Download size={14} /> {t('download')}
                  </a>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 px-3 pb-2 bg-white">
                <AudioBadge audio={f.audio ?? null} isAr={isAr} />
              </div>
              {f.transcript && <TranscriptBlock text={f.transcript} isAr={isAr} />}
              {f.caption && <TranscriptBlock text={f.caption} isAr={isAr} label="postCaption" copyLabel="copyCaption" />}
            </div>
          ))}
          {direct.map((v) => (
            <div key={v.url} className="rounded-xl overflow-hidden bg-black border border-sand/40">
              <video src={v.url} controls preload="metadata" playsInline className="w-full aspect-video bg-black" />
              <div className="flex items-center justify-end px-3 py-2 bg-white text-xs">
                <a href={v.url} download className="inline-flex items-center gap-1 text-copper font-bold">
                  <Download size={14} /> {t('download')}
                </a>
              </div>
            </div>
          ))}
        </div>
      )}
      {links.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {links.map((v) => (
            <a key={v.url} href={v.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-white border border-sand/50 text-sm text-charcoal hover:border-copper">
              <Film size={16} className="text-copper" /> {v.url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 40)}
              <ExternalLink size={14} />
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

/** What the Arabic transcription found for a video — shown on EVERY processed
 *  video so a broker sees it was checked, not only the few with speech. */
export function AudioBadge({ audio, isAr, className = '' }: { audio: VideoAudio; isAr: boolean; className?: string }) {
  const t = makeT(isAr);
  if (!audio) return null;
  const style = audio === 'speech' ? 'bg-copper text-white' : 'bg-black/60 text-white';
  const label = audio === 'speech' ? t('audioSpeech') : audio === 'music' ? t('audioMusic') : t('audioSilent');
  const Icon = audio === 'speech' ? Mic : audio === 'music' ? Music : VolumeX;
  return (
    <span className={`${className} inline-flex items-center gap-1 text-sm px-1.5 py-0.5 rounded-sm font-bold ${style}`}>
      <Icon size={16} aria-hidden /> {label}
    </span>
  );
}

export function TranscriptBlock({
  text, isAr, label = 'transcript', copyLabel = 'copyTranscript',
}: {
  text: string;
  isAr: boolean;
  label?: 'transcript' | 'postCaption';
  copyLabel?: 'copyTranscript' | 'copyCaption';
}) {
  const t = makeT(isAr);
  return (
    <details className="bg-cream-50 border-t border-sand/40 text-xs text-charcoal">
      <summary className="cursor-pointer px-3 py-2 font-bold text-copper">{t(label)}</summary>
      <div className="px-3 pb-3 leading-6 whitespace-pre-line max-h-48 overflow-y-auto">{text}</div>
      <div className="px-3 pb-2">
        <BrokerActionButton scope={text} action={(current) => copyText(text, t('copied'), t('copyFailed'), current)} failure={t('copyFailed')} success={t('copied')}><Copy size={20} />{t(copyLabel)}</BrokerActionButton>
      </div>
    </details>
  );
}

// ── Documents ──────────────────────────────────────────────────────────────

export function DocumentsSection({
  files, externalLinks, isAr,
}: {
  files: PortalFile[];
  externalLinks: Array<{ label: string; url: string }>;
  isAr: boolean;
}) {
  const t = makeT(isAr);
  const [viewing, setViewing] = useState<PortalFile | null>(null);
  if (files.length + externalLinks.length === 0) return <EmptySection isAr={isAr} />;
  return (
    <div className="space-y-5">
      {files.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {files.map((f) => {
            const isPdf = f.kind === 'pdf' || f.mime_type === 'application/pdf';
            return (
              <div key={f.id} className="flex items-center gap-3 p-3 rounded-xl bg-white border border-sand/50">
                <div className="w-11 h-11 rounded-lg bg-copper/10 text-copper flex items-center justify-center shrink-0">
                  <FileText size={22} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold text-chocolate truncate">{f.name}</div>
                  <div className="text-xs text-charcoal/50">{isPdf ? 'PDF' : (f.kind ?? '').toUpperCase()} · {fmtBytes(f.size_bytes)}</div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {isPdf ? (
                    <Button tone="secondary" onClick={() => setViewing(f)}>{t('open')}</Button>
                  ) : (
                    <a href={f.url} target="_blank" rel="noreferrer" className="px-3 py-1.5 rounded-lg text-xs font-bold bg-copper text-white hover:bg-terracotta">
                      {t('open')}
                    </a>
                  )}
                  {f.download && (
                    <a href={f.download} aria-label={t('download')} className="p-2 rounded-lg border border-sand/60 text-charcoal hover:border-copper hover:text-copper">
                      <Download size={16} />
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {externalLinks.length > 0 && (
        <div>
          <div className="text-xs font-bold text-charcoal/50 mb-2">{t('externalLinks')}</div>
          <div className="flex flex-wrap gap-2">
            {externalLinks.map((l) => (
              <a key={l.url} href={l.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-white border border-sand/50 text-sm text-charcoal hover:border-copper">
                <ExternalLink size={15} className="text-copper" /> {l.label}
              </a>
            ))}
          </div>
        </div>
      )}
      {viewing && (
        <Overlay open title={viewing.name} size="wide" onClose={() => setViewing(null)}>
          <div className="customer-standard space-y-3">
            {viewing.download && <a href={viewing.download} className="inline-flex items-center gap-2"><Download aria-hidden size={20} />{t('download')}</a>}
            <div className="customer-public-document"><Suspense fallback={<LoadingShapes variant="cards" />}><PdfViewer url={viewing.url} isAr={isAr} /></Suspense></div>
          </div>
        </Overlay>
      )}
    </div>
  );
}
