import { createBrowserClient } from '@supabase/ssr';
import { configured, supabaseKey, supabaseUrl } from './config';

export function createClient() {
  if (!configured) throw new Error('Account access is unavailable.');
  return createBrowserClient(supabaseUrl, supabaseKey);
}
