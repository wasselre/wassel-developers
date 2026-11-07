import { supabase } from '@/lib/supabase';

export type PartnerAvailability = 'available' | 'reserved' | 'sold' | 'unknown';

export interface PartnerObservation {
  supplier: string;
  supplier_key: string;
  project_code: string;
  unit_code: string;
  source_note: string;
  observed_at: string;
  availability: PartnerAvailability;
  price_sar: number | null;
}

export async function readPartnerInventory(offset: number, pageSize: number) {
  if (!supabase) throw new Error('Inventory connection unavailable');
  const { data, error } = await supabase.from('app_partner_inventory')
    .select('supplier,supplier_key,project_code,unit_code,source_note,observed_at,availability,price_sar')
    .order('observed_at', { ascending: false }).order('supplier_key').order('project_code').order('unit_code')
    .range(offset, offset + pageSize);
  if (error) throw error;
  return data as PartnerObservation[];
}

export async function savePartnerObservation(observation: PartnerObservation) {
  if (!supabase) throw new Error('Inventory connection unavailable');
  const { error } = await supabase.rpc('app_partner_inventory_save', { p_observation: observation });
  if (error) throw error;
}
