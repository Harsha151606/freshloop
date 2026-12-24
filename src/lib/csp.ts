export function contentPolicy(nonce?: string) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const dev = process.env.NODE_ENV === 'development';
  const scripts = nonce ? "'nonce-" + nonce + "' 'strict-dynamic'" : "'self' 'unsafe-inline'";
  return [
    "default-src 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "form-action 'self'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    'script-src ' + scripts + (dev ? " 'unsafe-eval'" : ''),
    "connect-src 'self'" + (url ? ' ' + new URL(url).origin : '') + (dev ? ' ws: wss:' : ''),
  ].join('; ');
}
