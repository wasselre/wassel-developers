import type { AppModel } from '@/types';
import { HEARD_ABOUT_FIELD, clientSource, clientSourceLabel } from '@/lib/clientSource';

/**
 * Where the client came from, for a line of the client's summary: the recorded ad, the client's own answer, or «غير مسجل».
 * It says when it comes from an ad, so nobody asks the client what is already known.
 */
export default function ClientSourceFact({ data, model, isAr }: { data: Record<string, unknown>; model: AppModel; isAr: boolean }) {
  const source = clientSource(data);
  const field = model.schema.sections.flatMap((section) => section.fields).find((item) => item.name === HEARD_ABOUT_FIELD);
  const label = clientSourceLabel(source.value, isAr, field?.options);
  if (!source.value) return <span className="client-tab__empty-value">{label}</span>;
  return <span>{label}{source.recordedAd && <span className="client-tab__meta"> · {isAr ? 'مسجل من الإعلان' : 'recorded from the ad'}</span>}</span>;
}
