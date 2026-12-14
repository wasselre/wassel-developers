// A voice note recorded in the browser (MediaRecorder): HQ's sales contact window keeps it for review (play, record
// again, delete) until the form is saved; the development space can take it at once. At most ten minutes, with a
// visible clock; it stops by itself at the limit. Nothing leaves the page here: the caller uploads the file.
import { useEffect, useRef, useState } from 'react';
import { Mic, RotateCcw, Square, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { useHqText } from '../../hqI18n';

export const MAX_RECORDING_SECONDS = 600;

export type Recording = { file: File; durationS: number };

const WORDS = {
  ar: {
    record: 'تسجيل صوتي',
    stop: 'إيقاف التسجيل',
    recording: 'جارٍ التسجيل…',
    limit: 'يتوقف التسجيل وحده بعد عشر دقائق.',
    again: 'إعادة التسجيل',
    remove: 'حذف التسجيل',
    refused: 'لم يُسمح للمتصفح باستخدام الميكروفون. اسمح له من إعدادات المتصفح ثم أعد المحاولة.',
    busy: 'يجري حفظ التسجيل',
    player: 'التسجيل الصوتي',
  },
  en: {
    record: 'Record a voice note',
    stop: 'Stop recording',
    recording: 'Recording…',
    limit: 'Recording stops by itself after ten minutes.',
    again: 'Record again',
    remove: 'Delete the recording',
    refused: 'The browser was not allowed to use the microphone. Allow it in the browser settings and try again.',
    busy: 'The recording is being saved',
    player: 'Voice note',
  },
} as const;

/** «3:07» with Latin digits. */
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export const canRecord = () => typeof window !== 'undefined' && typeof window.MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

/**
 * keep (default): the recording stays under the button with a player, «إعادة التسجيل» and «حذف التسجيل»; `value` and
 * `onChange` hold it. Without keep, `onChange` receives it as soon as it stops and the control is ready again.
 * Hidden where the browser cannot record.
 */
export function VoiceRecorder({ value, onChange, keep = true, busy = false, label }: {
  value?: Recording | null; onChange: (recording: Recording | null) => void; keep?: boolean; busy?: boolean; label?: string;
}) {
  const { language } = useHqText();
  const T = WORDS[language];
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const started = useRef(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  // The player's link follows the kept recording and is let go with it.
  useEffect(() => {
    if (!keep || !value || typeof URL.createObjectURL !== 'function') { setUrl(null); return undefined; }
    const link = URL.createObjectURL(value.file);
    setUrl(link);
    return () => URL.revokeObjectURL(link);
  }, [keep, value]);

  // Leaving the window mid-recording stops the microphone.
  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current);
    if (recorder.current?.state === 'recording') recorder.current.stop();
  }, []);

  if (!canRecord()) return null;

  const stop = () => {
    if (timer.current) { clearInterval(timer.current); timer.current = null; }
    if (recorder.current?.state === 'recording') recorder.current.stop();
    setRecording(false);
  };

  const start = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks: Blob[] = [];
      const next = new MediaRecorder(stream);
      next.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      next.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        const type = (next.mimeType || 'audio/webm').split(';')[0]!.replace(/^video\//, 'audio/');
        const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
        const durationS = Math.min(MAX_RECORDING_SECONDS, Math.round((Date.now() - started.current) / 1000));
        const file = new File(chunks, `voice-note-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.${ext}`, { type });
        if (file.size > 0) onChange({ file, durationS });
      };
      recorder.current = next;
      started.current = Date.now();
      setSeconds(0);
      next.start();
      setRecording(true);
      timer.current = setInterval(() => {
        const elapsed = (Date.now() - started.current) / 1000;
        setSeconds(elapsed);
        if (elapsed >= MAX_RECORDING_SECONDS) stop();
      }, 250);
    } catch {
      setError(T.refused);
    }
  };

  const kept = keep && value && !recording;
  return (
    <div className="flex flex-col gap-2">
      {recording ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button tone="secondary" icon={<Square aria-hidden="true" />} onClick={stop}>{T.stop}</Button>
          <p role="status" className="text-base font-bold text-brand-shade">
            {T.recording} <bdi dir="ltr" className="tabular-nums">{clock(seconds)}</bdi>
          </p>
        </div>
      ) : kept ? (
        <div className="flex flex-col gap-2">
          {url && <audio controls src={url} aria-label={T.player} className="w-full max-w-md" />}
          {/* The player shows the length itself; the time alone only while it is not there yet. */}
          {!url && <p className="text-sm text-brand-earth"><bdi dir="ltr">{clock(value.durationS)}</bdi></p>}
          <div className="flex flex-wrap gap-2">
            <Button tone="secondary" icon={<RotateCcw aria-hidden="true" />} disabledReason={busy ? T.busy : undefined}
              onClick={() => { onChange(null); void start(); }}>{T.again}</Button>
            <Button tone="quiet" icon={<Trash2 aria-hidden="true" />} disabledReason={busy ? T.busy : undefined}
              onClick={() => onChange(null)}>{T.remove}</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <div>
            <Button tone="secondary" icon={<Mic aria-hidden="true" />} disabledReason={busy ? T.busy : undefined}
              onClick={() => void start()}>{label ?? T.record}</Button>
          </div>
          <p className="text-sm text-brand-earth">{T.limit}</p>
        </div>
      )}
      {error && <p role="alert" className="text-base text-[#8E2F22]">{error}</p>}
    </div>
  );
}
