import { useStandardLanguage } from '@/components/ui/standard/language';
import { PlatformMark, type PlatformKey } from '@/components/ui/standard/PlatformMark';
import { useSignedThumb } from '@/lib/files/signedViewUrlBatch';
import type { WorkspaceData } from '@/lib/marketingOS/app';
import { FileWarning, Image as ImageIcon, Play } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import Thumb, { type ThumbAsset } from '../components/Thumb';
import { isImageAsset, needsSigning } from '../lib/assetUrls';
import './PostChip.css';

/**
 * The asset that pictures a work: its current final file; a first slide for a carousel; null when there is none.
 * The files are taken in the order the workspace reads them, which is the order publishing sends them in. A picture is
 * preferred over a video, which can only be drawn when its file has a still; a work with a video alone gives the video.
 */
export function contentAsset(data: Pick<WorkspaceData, 'assets' | 'links'>, contentId: string): ThumbAsset | null {
  const finals = data.links
    .filter((link) => link.content_id === contentId && !link.superseded_at && link.role.startsWith('final'))
    .flatMap((link): ThumbAsset[] => {
      const asset = data.assets.find((row) => row.id === link.asset_id);
      // Older library rows carry their public addresses beside the typed columns.
      const { url = null, thumb_url = null } = (asset ?? {}) as { url?: string | null; thumb_url?: string | null };
      return asset ? [{ file_id: asset.file_id, url, thumb_url, kind: asset.kind as ThumbAsset['kind'], mime_type: asset.mime_type }] : [];
    });
  return finals.find(isImageAsset) ?? finals[0] ?? null;
}

export type PostTone = 'planned' | 'scheduled' | 'published' | 'attention';
/** One short word for each state, whole in a month cell. */
export const SHORT_STATE: Record<PostTone, [string, string]> = { planned: ['مخطط', 'Planned'], scheduled: ['مجدول', 'Scheduled'], published: ['منشور', 'Posted'], attention: ['انتباه', 'Attention'] };

export interface PostChipProps {
  title: string;
  asset: ThumbAsset | null;
  platform?: PlatformKey;
  /** The state's shape, so colour is never alone. */
  icon?: ReactNode;
  /** The state in words, always readable by a screen reader. */
  state: string;
  /** What a compact chip writes instead, when the full words do not fit one (SHORT_STATE); the full ones are still read. */
  short?: string;
  tone: PostTone;
  /** A warning about the work: "Facts changed". Its words show on a card; a compact chip shows its icon. */
  flag?: string;
  /** 'compact' for a month cell or a tray; 'card' for a week column or a phone row, with every word written out. */
  size?: 'compact' | 'card';
  /** A link or a button; neither = plain text. */
  to?: string;
  onClick?: () => void;
}

/**
 * One post as a small picture chip: what it looks like, its name, where it goes and how it stands. A card lays itself
 * out by its own width: picture on top in a narrow week column, picture beside the words in a wide row. A work with no
 * picture yet keeps a small shape beside its name in both, never a large empty frame.
 * It asks for its own picture: the chips drawn together are gathered into one request (useSignedThumb), so a page needs
 * no <ThumbSigner> around them, and a chip that is not on screen asks for nothing.
 */
export function PostChip({ title, asset, platform, icon, state, short, tone, flag, size = 'compact', to, onClick }: PostChipProps) {
  const ar = useStandardLanguage() === 'ar';
  const compact = size === 'compact';
  // A signed link lives five minutes; a picture that first loads after that is asked for once more.
  const [again, setAgain] = useState(0);
  const body = (
    <span className="post-chip__in">
      <span className="post-chip__pic">
        <Picture key={again} asset={asset} ar={ar} onFail={() => setAgain((n) => Math.min(n + 1, 1))} />
        {flag && compact && <span className="post-chip__alert" aria-hidden="true"><FileWarning /></span>}
        {platform && <PlatformMark platform={platform} size={24} named className="post-chip__mark" />}
      </span>
      <span className="post-chip__words">
        <bdi className="post-chip__title">{title}</bdi>
        <span className="post-chip__line">
          <span className="post-chip__state">{icon && <span className="post-chip__icon" aria-hidden="true">{icon}</span>}{compact && short ? <><span aria-hidden="true">{short}</span><span className="post-chip__read">{state}</span></> : <span>{state}</span>}</span>
          {flag && (compact ? <span className="post-chip__read">{flag}</span> : <span className="post-chip__flag"><FileWarning aria-hidden="true" /><span>{flag}</span></span>)}
        </span>
      </span>
    </span>
  );
  const shared = { className: `post-chip post-chip--${size} post-chip--${tone}${asset ? '' : ' post-chip--bare'}`, title: [title, state, flag].filter(Boolean).join(' · ') };
  // The chip itself never starts a browser drag; a page that lets people drag one wraps it.
  if (to) return <Link {...shared} to={to} draggable={false} onClick={onClick}>{body}</Link>;
  if (onClick) return <button {...shared} type="button" onClick={onClick}>{body}</button>;
  return <span {...shared}>{body}</span>;
}

/** The work's picture, small when the file has a small one; a video's still; else a shape, and why in words. */
function Picture({ asset, ar, onFail }: { asset: ThumbAsset | null; ar: boolean; onFail: () => void }) {
  const signed = useSignedThumb(asset && needsSigning(asset) ? asset.file_id : null);
  const image = Boolean(asset && isImageAsset(asset));
  // Without a still, a video's only link is the video itself, which is no picture.
  const still = asset?.thumb_url ?? (signed && (image || signed.thumb !== signed.full) ? signed.thumb : null);
  const missing = !asset ? (ar ? 'لا صورة بعد' : 'No picture yet') : still || image ? '' : ar ? 'فيديو' : 'Video';
  return <>
    <span className="post-chip__art" aria-hidden="true" onErrorCapture={onFail}>
      <Thumb thumbUrl={still} alt="" style={ART} fallback={asset && !image ? <Play /> : <ImageIcon />} />
    </span>
    {missing && <span className="post-chip__missing">{missing}</span>}
  </>;
}

/** The picture fills the frame PostChip.css draws, whatever its size. */
const ART = { width: '100%', height: '100%', flex: 'none', border: 0, borderRadius: 0, background: 'transparent', color: 'inherit' } as const;
