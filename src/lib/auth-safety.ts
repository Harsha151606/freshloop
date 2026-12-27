import type { UserRole } from './types';
export function profileRole(profile: unknown, metadata: unknown): UserRole {
  const roles: UserRole[] = ['donor','recipient','volunteer','admin'];
  if (roles.includes(profile as UserRole)) return profile as UserRole;
  return ['donor','recipient','volunteer'].includes(metadata as string) ? metadata as UserRole : 'donor';
}
export function safeNextPath(value: string | null): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(value)) return '/dashboard';
  try {
    const url = new URL(value, 'https://freshloop.invalid');
    return url.origin === 'https://freshloop.invalid' ? url.pathname + url.search + url.hash : '/dashboard';
  } catch { return '/dashboard'; }
}
