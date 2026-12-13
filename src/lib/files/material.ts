import { supabase } from '@/lib/supabase';

/** What became of each uploaded file on the Marketing material page (app_marketing_material_add). */
export interface MaterialAdded {
  added: string[];
  /** On the page before this. */
  already: string[];
  /** On the page, but not under the project that was asked for. */
  elsewhere: string[];
  /** Not this person's to add: someone else uploaded it, or only named people may open it. */
  refused: string[];
}

/** The database takes this many files at a time. */
const AT_ONCE = 200;

/** Puts uploaded files on Marketing material, under a project when one is chosen. Repeating it adds nothing twice. */
export async function addMarketingMaterial(fileIds: string[], projectId: string): Promise<MaterialAdded> {
  if (!supabase) throw new Error('Supabase not configured');
  const all: MaterialAdded = { added: [], already: [], elsewhere: [], refused: [] };
  for (let from = 0; from < fileIds.length; from += AT_ONCE) {
    const { data, error } = await supabase.rpc('app_marketing_material_add', { p_files: fileIds.slice(from, from + AT_ONCE), p_project: projectId || null });
    if (error) throw error;
    const part = data as MaterialAdded;
    for (const key of ['added', 'already', 'elsewhere', 'refused'] as const) all[key].push(...part[key]);
  }
  return all;
}
