import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { createClient } from '@/utils/supabase/server';
import { safeNextPath } from '@/lib/auth-safety';

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const next = safeNextPath(url.searchParams.get('next'));
  if (code) {
    try {
      const supabase = createClient(await cookies());
      if (supabase) {
        const { error } = await supabase.auth.exchangeCodeForSession(code);
        if (!error) return NextResponse.redirect(new URL(next, url.origin));
      }
    } catch { /* Invalid or unavailable sign-in returns to the login screen. */ }
  }
  return NextResponse.redirect(new URL('/login?error=auth-code-error', url.origin));
}
