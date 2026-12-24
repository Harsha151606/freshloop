import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { createClient } from '@/utils/supabase/server';
import { configured, demoEnabled } from '@/utils/supabase/config';
import type { AuthUser } from './auth-context';
import type { UserRole } from './types';

export const getServerProfile = cache(async (): Promise<AuthUser | null> => {
  if (!configured) return null;
  const db = createClient(await cookies());
  const { data } = await db.auth.getClaims();
  if (!data?.claims.sub) redirect('/login');
  if (data.claims.is_anonymous) return null;
  const { data: profile, error } = await db
    .from('profiles')
    .select('id,full_name,role,organization_id,organization_name,avatar_initials')
    .eq('id', data.claims.sub)
    .single();
  if (error || !profile || !['admin', 'donor', 'volunteer', 'recipient'].includes(profile.role)) return null;
  return {
    id: profile.id,
    email: data.claims.email || '',
    fullName: profile.full_name,
    role: profile.role,
    organizationId: profile.organization_id,
    organizationName: profile.organization_name,
    avatarInitials: profile.avatar_initials,
    isDemo: false,
  };
});

export async function requireRole(role: UserRole) {
  if (demoEnabled) return;
  const profile = await getServerProfile();
  if (!profile || profile.role !== role) redirect('/dashboard');
}

export async function signOutAction() {
  'use server';
  if (configured) await createClient(await cookies()).auth.signOut({ scope: 'local' });
  redirect('/login');
}
