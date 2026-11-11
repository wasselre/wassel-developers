import { aiFeatureNotOfferedMessage } from '../lib/aiUsage.js';

export function fileAiNotInPlan(): { p_error: string; p_error_kind: 'feature_not_offered' } {
  return { p_error: aiFeatureNotOfferedMessage('file_tagging'), p_error_kind: 'feature_not_offered' };
}
