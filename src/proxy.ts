import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { configured, demoEnabled, supabaseKey, supabaseUrl } from '@/utils/supabase/config';

import { contentPolicy } from '@/lib/csp';

export const config = {
  matcher: ['/dashboard/:path*', '/login', '/register', '/forgot-password', '/reset-password'],
};

export async function proxy(request: NextRequest) {
  const protectedPage =
    request.nextUrl.pathname.startsWith('/dashboard') || request.nextUrl.pathname === '/reset-password';
  if (!configured) {
    return protectedPage && !demoEnabled
      ? NextResponse.redirect(new URL('/login', request.url))
      : NextResponse.next();
  }
  // Dynamic account and dashboard pages get a new CSP nonce per document.
  const policy = contentPolicy(Buffer.from(crypto.randomUUID()).toString('base64'));
  request.headers.set('Content-Security-Policy', policy);
  let response = NextResponse.next({ request });
  const supabase = createServerClient(supabaseUrl, supabaseKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(changes, headers) {
        changes.forEach(({ name, value }) => request.cookies.set(name, value));
        const previous = response;
        response = NextResponse.next({ request });
        previous.cookies.getAll().forEach((cookie) => response.cookies.set(cookie));
        changes.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        Object.entries(headers).forEach(([key, value]) => response.headers.set(key, value));
      },
    },
  });
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims.sub);
  if (signedIn !== protectedPage) {
    const redirect = NextResponse.redirect(new URL(signedIn ? '/dashboard' : '/login', request.url));
    response.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie));
    response = redirect;
  }
  response.headers.set('Content-Security-Policy', policy);
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}
