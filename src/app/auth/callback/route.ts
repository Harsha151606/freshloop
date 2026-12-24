import { cookies } from 'next/headers';
import { createClient } from '@/utils/supabase/server';
import { configured } from '@/utils/supabase/config';

// A relative Location keeps redirects on the browser's origin, including behind a proxy.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const code = params.get('code');
  let location = '/login?error=auth-code-error';
  if (configured && code && code.length <= 2048) {
    const { error } = await createClient(await cookies()).auth.exchangeCodeForSession(code);
    if (!error) location = params.get('next') === '/reset-password' ? '/reset-password' : '/dashboard';
  }
  return new Response(null, {
    status: 303,
    headers: {
      Location: location,
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
    },
  });
}
