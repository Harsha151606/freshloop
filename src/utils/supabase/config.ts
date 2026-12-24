// A production build can never mix a real account and a local demo persona.
export const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || '';
export const supabaseKey =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
  '';
export const configured = Boolean(supabaseUrl && supabaseKey);
export const demoEnabled =
  !supabaseUrl &&
  !supabaseKey &&
  (process.env.NEXT_PUBLIC_DEMO_MODE === 'true' || process.env.NODE_ENV === 'development');
