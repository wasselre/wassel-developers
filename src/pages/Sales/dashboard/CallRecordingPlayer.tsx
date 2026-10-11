import { useEffect, useState } from 'react';
import { Play } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { signViewUrl } from '@/lib/files/client';

/**
 * The call's recording, played in place (the Maqsam import stores it as an
 * audio file on the phone_calls record). The link is signed under the
 * viewer's own access, exactly like opening it from the call's files, and
 * expires after five minutes — a new one is signed on retry.
 */
export default function CallRecordingPlayer({ recordId, isAr }: { recordId: string; isAr: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'none' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setState('loading'); setUrl(null);
    void (async () => {
      try {
        if (!supabase) throw new Error('not configured');
        const { data, error } = await supabase.from('files').select('id').eq('record_id', recordId).like('mime_type', 'audio/%')
          .order('created_at', { ascending: false }).limit(1);
        if (error) throw error;
        const fileId = data?.[0]?.id as string | undefined;
        if (!fileId) { if (live) setState('none'); return; }
        const signed = await signViewUrl(fileId);
        if (live) { setUrl(signed.url); setState('ready'); }
      } catch {
        if (live) setState('error');
      }
    })();
    return () => { live = false; };
  }, [recordId, attempt]);

  return (
    <div className="mb-4">
      <h3 className="font-bold mb-2 inline-flex items-center gap-1.5"><Play size={14} />{isAr ? 'التسجيل' : 'Recording'}</h3>
      {state === 'loading' && <p className="text-xs text-charcoal/50">{isAr ? 'جارٍ تجهيز التسجيل…' : 'Preparing the recording…'}</p>}
      {state === 'ready' && url && (
        <audio controls preload="metadata" src={url} className="w-full max-w-xl" onError={() => setState('error')} />
      )}
      {state === 'none' && <p className="text-xs text-charcoal/50">{isAr ? 'لم يُحفظ ملف التسجيل بعد.' : 'The recording file is not stored yet.'}</p>}
      {state === 'error' && (
        <p className="text-xs text-charcoal/60">
          {isAr ? 'تعذّر تشغيل التسجيل (قد لا تملك صلاحية ملفات المكالمات). ' : 'The recording could not be played (you may not have access to call files). '}
          <button type="button" className="text-copper font-semibold" onClick={() => setAttempt((n) => n + 1)}>{isAr ? 'إعادة المحاولة' : 'Retry'}</button>
        </p>
      )}
    </div>
  );
}
