import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { GalleryHorizontalEnd, ImageIcon, Play } from 'lucide-react';
import { privateFileUrls } from '@/lib/files/privateUrls';
import type { Content, WorkspaceData } from '@/lib/marketingOS/app';
import { supabase } from '@/lib/supabase';

/** The finished file a row shows: a final picture or video that has not been replaced. */
export function finishedFile(c: Content, data: Pick<WorkspaceData, 'links' | 'assets'>): string | null {
  const ids = new Set(data.links.filter((l) => l.content_id === c.id && l.role.startsWith('final') && !l.superseded_at).map((l) => l.asset_id));
  return data.assets.find((a) => ids.has(a.id) && a.file_id && /^(image|video)\//.test(a.mime_type ?? ''))?.file_id ?? null;
}

type Ask = (fileId: string) => void;
const Pictures = createContext<{ urls: Record<string, string>; ask: Ask }>({ urls: {}, ask: () => undefined });

/**
 * Private links for the pictures on screen only, asked for together through the app's own read (the Files library's). The
 * person's access decides each file; one that is refused, or cannot be read, leaves the row its shape.
 */
export function RequestPictures({ children }: { children: ReactNode }) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const asked = useRef(new Set<string>()), waiting = useRef<string[]>([]), timer = useRef<ReturnType<typeof setTimeout> | null>(null), live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  const ask = useCallback<Ask>((id) => {
    const client = supabase;
    if (!client || asked.current.has(id)) return;
    asked.current.add(id);
    waiting.current.push(id);
    timer.current ??= setTimeout(() => {
      timer.current = null;
      const ids = waiting.current.splice(0);
      if (!live.current) return;
      void privateFileUrls(client, ids)
        .then(({ thumb }) => { if (live.current) setUrls((old) => ({ ...old, ...thumb })); })
        .catch((reason) => console.error('[marketing] request pictures', reason));
    }, 60);
  }, []);
  const value = useMemo(() => ({ urls, ask }), [urls, ask]);
  return <Pictures.Provider value={value}>{children}</Pictures.Provider>;
}

const ICON = { image: ImageIcon, video: Play, carousel: GalleryHorizontalEnd };

/** The small picture at a row's start: the finished file, or the post's own shape and kind while there is none. */
export function RequestPicture({ fileId, aspect, format }: { fileId: string | null; aspect?: string; format?: Content['format'] }) {
  const { urls, ask } = useContext(Pictures);
  const ref = useRef<HTMLSpanElement>(null);
  const [broken, setBroken] = useState<string | null>(null);
  useEffect(() => {
    if (!fileId) return undefined;
    if (!ref.current || typeof IntersectionObserver === 'undefined') { ask(fileId); return undefined; }
    const watch = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) { ask(fileId); watch.disconnect(); }
    });
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, [fileId, ask]);
  const url = fileId ? urls[fileId] : undefined;
  const Icon = ICON[format ?? 'image'];
  const [w, h] = (aspect ?? '').split(':').map(Number);
  return (
    <span ref={ref} className="rq-picture" aria-hidden="true">
      {url && url !== broken
        ? <img src={url} alt="" decoding="async" onError={() => setBroken(url)} />
        : <span className="rq-picture__shape" style={{ '--rq-shape': w && h ? w / h : 1 } as CSSProperties}><Icon /></span>}
    </span>
  );
}
