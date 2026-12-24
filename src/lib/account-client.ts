import type { RegisterInput } from './auth-validation';

type Action =
  | { action: 'login'; email: string; password: string }
  | ({ action: 'register' } & Omit<RegisterInput, 'confirmPassword'>)
  | { action: 'recover'; email: string }
  | { action: 'password'; password: string }
  | { action: 'logout' };

export async function accountAction(payload: Action) {
  const result = await fetch('/api/account', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    credentials: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
  });
  const { status } = await result.json();
  if (typeof status !== 'string') throw new Error('Invalid account response');
  return status;
}
