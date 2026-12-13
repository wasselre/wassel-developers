/** One attached file: its picture or video, its name and the way to open it whole. */
import { useEffect, useState } from 'react';
import { ExternalLink, FileImage } from 'lucide-react';
import { privateFileUrl } from '@/lib/files/privateUrls';
import type { Asset } from '@/lib/marketingOS/app';
import { supabase } from '@/lib/supabase';
import { marketingSafeError } from '../../MarketingFeedback';
import { ErrorNotice, useStudio } from '../../StudioWorkspace';

export function RequestFile({ asset }: { asset: Asset }) {
  const s = useStudio();
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    if (asset.file_id && supabase)
      privateFileUrl(supabase, asset.file_id)
        .then((r) => { if (active) setUrl(r.url); })
        .catch((e) => { if (active) setError(marketingSafeError(e, s.ar)); });
    return () => { active = false; };
  }, [asset.file_id]);
  const open = s.text('فتح', 'Open');
  return (
    <div className="rp-file">
      {url && asset.kind === 'photo' && <img src={url} alt={asset.title} />}
      {url && asset.kind === 'video' && <video src={url} aria-label={asset.title} controls preload="metadata" />}
      <div className="rp-file__line">
        {!(url && (asset.kind === 'photo' || asset.kind === 'video')) && <FileImage aria-hidden="true" />}
        <span className="rp-file__name" title={asset.title}><bdi>{asset.title}</bdi></span>
        {url && <a className="standard-button standard-button--secondary rp-file__open" href={url} target="_blank" rel="noopener noreferrer" aria-label={`${open}: ${asset.title}`}>{open}<ExternalLink aria-hidden="true" /></a>}
      </div>
      <ErrorNotice error={error || null} />
    </div>
  );
}
