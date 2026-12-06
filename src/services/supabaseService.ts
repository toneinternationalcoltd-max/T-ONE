import { createClient } from '@supabase/supabase-js';
import type { ERPState } from '../types/erp';

const SUPABASE_URL = 'https://yoovybyergxcgciitrch.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_ji2bStckZ5H6mT65a2D_IQ_xsVxmGpv';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: false },
});

export async function syncWorkspaceToSupabase(companyId: string, state: ERPState): Promise<boolean> {
  try {
    const { error } = await supabase
      .from('erp_workspaces')
      .upsert(
        {
          company_id: companyId,
          state_data: state,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'company_id' }
      );

    if (error) {
      console.warn('Supabase sync warning:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('Supabase sync exception:', err);
    return false;
  }
}

export async function loadWorkspaceFromSupabase(companyId: string): Promise<ERPState | null> {
  try {
    const { data, error } = await supabase
      .from('erp_workspaces')
      .select('state_data')
      .eq('company_id', companyId)
      .single();

    if (error || !data) {
      return null;
    }
    return data.state_data as ERPState;
  } catch {
    return null;
  }
}
