import { useState } from 'react';
import { supabase } from '@/lib/supabase';

/** The dashboard loads calls without transcripts (loadCalls.CALL_FIELDS); one
 * call's transcript is read under the viewer's own access when opened. */
export default function CallTranscript({ recordId, isAr }: { recordId: string; isAr: boolean }) {
  const [state, setState] = useState<{ status: 'idle' | 'loading' | 'ready' | 'error'; text: string }>({ status: 'idle', text: '' });
  const load = async () => {
    if (state.status !== 'idle' && state.status !== 'error') return;
    setState({ status: 'loading', text: '' });
    try {
      if (!supabase) throw new Error('not configured');
      const { data, error } = await supabase.from('records').select('transcription_text:data->>transcription_text').eq('id', recordId).maybeSingle();
      if (error) throw error;
      const text = (data as { transcription_text?: string | null } | null)?.transcription_text;
      setState({ status: 'ready', text: typeof text === 'string' ? text : '' });
    } catch {
      setState({ status: 'error', text: '' });
    }
  };
  return <details onToggle={e => { if ((e.currentTarget as HTMLDetailsElement).open) void load(); }}>
    <summary className="cursor-pointer font-medium text-copper">{isAr ? 'نص المكالمة' : 'Transcript'}</summary>
    {state.status === 'loading' && <p className="mt-3 text-xs text-charcoal/50">{isAr ? 'جارٍ تحميل النص…' : 'Loading the transcript…'}</p>}
    {state.status === 'error' && <p className="mt-3 text-xs text-charcoal/50">{isAr ? 'تعذر تحميل النص. أغلقه وافتحه للمحاولة مجددًا.' : 'The transcript could not be loaded. Close and reopen to retry.'}</p>}
    {state.status === 'ready' && (state.text
      ? <p dir="auto" className="whitespace-pre-wrap mt-3 text-charcoal/65 max-h-64 overflow-auto">{state.text}</p>
      : <p className="mt-3 text-xs text-charcoal/50">{isAr ? 'لا يوجد نص لهذه المكالمة.' : 'No transcript for this call.'}</p>)}
  </details>;
}
