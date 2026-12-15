/**
 * «إخفاء الكل» in the header's WhatsApp list: marks every one of the person's own open Meta notices read in one call
 * (migration 20261225300000). A line down is left: it closes by itself when the line is back.
 */
import { supabase } from '@/lib/supabase';

export async function markMetaNoticesRead(): Promise<number> {
  if (!supabase) throw new Error('The database is not configured.');
  const { data, error } = await supabase.rpc('app_whatsapp_line_notices_read_meta');
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}
