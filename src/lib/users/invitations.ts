import { supabase } from '../supabase';

/** Confirm the roster write before the server creates a login identity. */
export async function confirmInvitationPerson(id: string, email: string): Promise<string | null> {
  if (!supabase) return 'Authentication is not configured.';
  for (let attempt = 0; attempt < 15; attempt++) {
    const { data, error } = await supabase.from('users').select('id,email,is_active').eq('id', id).maybeSingle();
    if (error) return 'Could not confirm the saved person. Save again before creating an invitation.';
    if (data?.email?.trim().toLowerCase() === email.trim().toLowerCase() && data.is_active) return null;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  return 'The person has not been saved online yet. Try again once the save completes.';
}
