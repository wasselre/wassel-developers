/** The finished files as the phone shows them: their private links and their sizes, read as the person in the app. */
import { useEffect, useState } from 'react';
import { privateFileUrls } from '@/lib/files/privateUrls';
import type { Asset } from '@/lib/marketingOS/app';
import { supabase } from '@/lib/supabase';
import type { FinishedFile } from './previewOf';

export interface FinishedFiles { files: FinishedFile[]; loading: boolean; /** Some file could not be opened; the page's own cards say which. */ failed: boolean }

export function useFinishedFiles(assets: readonly Asset[]): FinishedFiles {
  const wanted = assets.filter((a) => a.file_id && (a.kind === 'photo' || a.kind === 'video'));
  const key = wanted.map((a) => `${a.file_id}:${a.kind}`).join(',');
  const [state, setState] = useState<FinishedFiles & { key: string }>({ key: '', files: [], loading: false, failed: false });
  useEffect(() => {
    let active = true;
    const client = supabase, ids = wanted.map((a) => a.file_id!);
    if (!client || !ids.length) return undefined;
    void Promise.all([privateFileUrls(client, ids), client.from('files').select('id,width_px,height_px').in('id', ids)]).then(([urls, sizes]) => {
      if (!active) return;
      const files = wanted.flatMap((a): FinishedFile[] => {
        const url = urls.full[a.file_id!], size = sizes.data?.find((row) => row.id === a.file_id);
        return url ? [{ fileId: a.file_id!, title: a.title, type: a.kind === 'video' ? 'video' : 'image', url, still: urls.thumb[a.file_id!], width: Number(size?.width_px) || 0, height: Number(size?.height_px) || 0 }] : [];
      });
      setState({ key, files, loading: false, failed: files.length < wanted.length });
    }).catch(() => { if (active) setState({ key, files: [], loading: false, failed: true }); });
    return () => { active = false; };
  }, [key]);
  if (!key) return { files: [], loading: false, failed: false };
  return state.key === key ? state : { files: [], loading: true, failed: false };
}
