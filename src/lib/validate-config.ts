// Next.js inlines NEXT_PUBLIC_* values into JavaScript. Check them before bundling.
function isPublicKey(key: string) {
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) return true;
  // Recognize the legacy public key format. This is a build-time label check,
  // never authentication or a way to authorize requests.
  const parts = key.split('.');
  if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) return false;
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')).role === 'anon';
  } catch {
    return false;
  }
}

function validateOrigin(raw: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Invalid public origin');
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
    (raw !== url.origin && raw !== url.origin + '/')
  ) {
    throw new Error('Public URLs must be bare HTTPS origins or local loopback origins');
  }
}

export function checkPublicConfig(env: Record<string, string | undefined>) {
  const url = env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const app = env.NEXT_PUBLIC_APP_URL?.trim();
  const keys = [env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, env.NEXT_PUBLIC_SUPABASE_ANON_KEY]
    .map((key) => key?.trim() || '')
    .filter(Boolean);
  if (!keys.every(isPublicKey))
    throw new Error('Only Supabase publishable or legacy anon keys may be public');
  if (Boolean(url) !== Boolean(keys.length))
    throw new Error('Configure both the Supabase URL and its public key');
  if (url) {
    validateOrigin(url);
    if (env.NEXT_PUBLIC_DEMO_MODE === 'true') throw new Error('Disable demo mode for live accounts');
  }
  if (app) validateOrigin(app);
}
