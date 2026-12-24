import { cookies } from 'next/headers';
import { z } from 'zod';
import { json, readInput } from '@/lib/api-input';
import { validatePassword, validateRegistration } from '@/lib/auth-validation';
import { configured } from '@/utils/supabase/config';
import { createClient } from '@/utils/supabase/server';

const email = z.string().trim().email().max(320);
const password = z.string().min(1).max(4096);
const newPassword = password.refine((value) => validatePassword(value).isValid);
const schema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('login'), email, password }),
  z.strictObject({
    action: z.literal('register'),
    email,
    password: newPassword,
    role: z.enum(['donor', 'recipient', 'volunteer']),
    fullName: z.string().trim().min(2).max(100),
    organizationName: z.string().trim().max(120).optional(),
    phone: z.string().trim().max(32).optional(),
  }),
  z.strictObject({ action: z.literal('recover'), email }),
  z.strictObject({ action: z.literal('password'), password: newPassword }),
  z.strictObject({ action: z.literal('logout') }),
]);

// Only the request's session and public Supabase key are used here. Return a
// small result code, never a provider response, tokens, credentials or profile.
export async function POST(req: Request) {
  const site = new URL(process.env.NEXT_PUBLIC_APP_URL || req.url).origin;
  if (
    req.headers.get('origin') !== site ||
    ![null, 'same-origin'].includes(req.headers.get('sec-fetch-site'))
  ) {
    return json({ status: 'forbidden' }, 403);
  }
  const data = await readInput(req, schema, site);
  if (data instanceof Response) return data;
  if (data.action === 'register' && !validateRegistration(data).isValid)
    return json({ status: 'invalid' }, 400);
  if (!configured) return json({ status: 'unavailable' }, 503);
  try {
    const { auth } = createClient(await cookies());
    switch (data.action) {
      case 'login': {
        const { data: account, error } = await auth.signInWithPassword({
          email: data.email,
          password: data.password,
        });
        if (error?.status === 429) return json({ status: 'limited' }, 429);
        if (error?.code === 'email_not_confirmed') return json({ status: 'confirm' }, 403);
        if (error?.status === 0 || (error?.status ?? 0) >= 500) return json({ status: 'unavailable' }, 503);
        if (error || !account.session) return json({ status: 'invalid' }, 401);
        return json({ status: 'signed-in' });
      }
      case 'register': {
        const { data: account, error } = await auth.signUp({
          email: data.email,
          password: data.password,
          options: {
            emailRedirectTo: site + '/auth/callback',
            data: {
              role: data.role,
              full_name: data.fullName,
              organization_name: data.role === 'volunteer' ? '' : data.organizationName,
              phone: data.phone || '',
            },
          },
        });
        if (error?.status === 429) return json({ status: 'limited' }, 429);
        if (error?.code === 'user_already_exists' || error?.code === 'email_exists')
          return json({ status: 'confirm' });
        if (error) return json({ status: error.status === 500 ? 'delivery' : 'invalid' }, 400);
        return json({ status: account.session ? 'signed-in' : 'confirm' });
      }
      case 'recover': {
        const { error } = await auth.resetPasswordForEmail(data.email, {
          redirectTo: site + '/auth/callback?next=/reset-password',
        });
        if (error?.status === 429) return json({ status: 'limited' }, 429);
        if (error) return json({ status: 'unavailable' }, 503);
        return json({ status: 'requested' });
      }
      case 'password': {
        const { error } = await auth.updateUser({ password: data.password });
        return error ? json({ status: 'failed' }, 400) : json({ status: 'updated' });
      }
      case 'logout': {
        const { error } = await auth.signOut({ scope: 'local' });
        return error ? json({ status: 'failed' }, 503) : json({ status: 'signed-out' });
      }
    }
  } catch {
    return json({ status: 'unavailable' }, 503);
  }
}
