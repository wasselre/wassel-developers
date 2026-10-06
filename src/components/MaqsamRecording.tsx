import { useEffect, useState } from 'react';
import { RefreshCw, Play } from 'lucide-react';
import { getRecording, type RecordingData } from '@/lib/maqsam/client';
import './maqsam.css';

export default function MaqsamRecording({ id, isAr }: { id: string; isAr: boolean }) {
  const [data, setData] = useState<RecordingData | null>(null); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const load = async (retry = false) => {
    setBusy(true); setError('');
    try { setData(await getRecording(id, retry)); } catch (e) { setError(e instanceof Error ? e.message : 'Recording unavailable.'); }
    finally { setBusy(false); }
  };
  useEffect(() => { let cancelled = false; setData(null); void getRecording(id).then(d => { if (!cancelled) setData(d); }).catch(e => { if (!cancelled) setError(e.message); }); return () => { cancelled = true; }; }, [id]);
  return <div className="maqsam-recording"><h4 className="text-xs font-semibold inline-flex items-center gap-1"><Play size={12}/>{isAr ? 'تسجيل خاص' : 'Private recording'}</h4>
    {data?.state === 'ready' && data.url ? <><audio controls preload="none" src={data.url} onError={() => setError(isAr ? 'انتهى رابط التشغيل أو تعذر تشغيل التسجيل. حدّث الرابط.' : 'Playback link expired or audio unavailable. Refresh the link.')}/><button type="button" disabled={busy} onClick={() => void load()}><RefreshCw size={12}/>{isAr ? 'تحديث رابط التشغيل' : 'Refresh playback link'}</button></> : <><p>{busy || !data && !error ? (isAr ? 'جارٍ تحميل التسجيل…' : 'Loading recording…') : data?.state === 'error' ? (isAr ? 'تعذر حفظ التسجيل. ما زالت المكالمة محفوظة ويمكن إعادة المحاولة.' : 'Recording archive failed. Call details are saved; retry the archive.') : (isAr ? 'التسجيل غير متاح من مقسم حتى الآن. تتم إعادة المحاولة تلقائياً عند المزامنة.' : 'Maqsam has not supplied the recording yet. Sync retries it automatically.')}</p><button type="button" disabled={busy} onClick={() => void load(true)}><RefreshCw size={12}/>{isAr ? 'إعادة المحاولة' : 'Retry recording'}</button></>}
    {error && <p role="alert" className="text-terracotta">{error}</p>}
  </div>;
}
