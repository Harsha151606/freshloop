'use client';

import { ButtonLink } from '@/components/ui';

import { useState } from 'react';
import Link from 'next/link';

import { Leaf, Eye, EyeOff, ArrowRight, AlertCircle, Sparkles } from 'lucide-react';
import { Button, Input, Card } from '@/components/ui';
import { accountAction } from '@/lib/account-client';
import { demoEnabled } from '@/utils/supabase/config';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!email.trim() || !password) {
      setError('Please enter both your email address and password');
      return;
    }

    setLoading(true);
    try {
      const status = await accountAction({ action: 'login', email: email.trim(), password });
      if (status === 'signed-in') {
        window.location.replace('/dashboard');
        return;
      }
      if (status === 'confirm') setError('Please confirm your email address before signing in.');
      else if (status === 'limited') setError('Too many attempts. Please wait and try again.');
      else if (status === 'invalid') setError('Invalid email or password.');
      else if (status === 'unavailable') setError('Account service unavailable. Please try again later.');
      else setError('Sign in failed. Please try again.');
    } catch {
      setError('Account service unavailable. Please try again later.');
    }
    setLoading(false);
  };

  return (
    <div className="min-h-screen bg-bg flex flex-col justify-center py-12 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        <Link href="/" className="flex items-center justify-center gap-2 mb-6">
          <div className="w-10 h-10 bg-forest-600 rounded-[var(--radius-md)] flex items-center justify-center">
            <Leaf className="w-5 h-5 text-white" />
          </div>
          <span className="text-xl font-bold text-text">
            Fresh<span className="text-forest-600">Loop</span>{' '}
            <span className="text-lime-500 text-xs font-semibold">AI</span>
          </span>
        </Link>
        <h2 className="text-center text-2xl font-bold tracking-tight text-text">Log in to your account</h2>
        <p className="mt-2 text-center text-sm text-text-secondary">
          Or{' '}
          <Link
            href="/register"
            className="font-medium text-forest-600 hover:text-forest-700 underline underline-offset-2"
          >
            create a new organization account
          </Link>
        </p>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md px-4 sm:px-0">
        <Card className="p-6 sm:p-8">
          {error && (
            <div className="mb-5 flex items-start gap-3 p-3.5 bg-red-50 border border-red-200 rounded-[var(--radius-md)] text-sm text-red-700">
              <AlertCircle className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
              <div>{error}</div>
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-5">
            <div>
              <Input
                label="Email address"
                id="email"
                type="email"
                autoComplete="email"
                required
                placeholder="name@organization.org"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="password" className="block text-sm font-medium text-text">
                  Password
                </label>
                <Link
                  href="/forgot-password"
                  className="text-xs font-medium text-forest-600 hover:text-forest-700"
                >
                  Forgot password?
                </Link>
              </div>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-2.5 text-text-muted hover:text-text cursor-pointer"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <Button
              type="submit"
              variant="primary"
              size="md"
              disabled={loading}
              className="w-full flex items-center justify-center"
            >
              {loading ? (
                <div className="flex items-center gap-2">
                  <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  <span>Signing in...</span>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <span>Sign In</span>
                  <ArrowRight className="w-4 h-4" />
                </div>
              )}
            </Button>
          </form>

          {demoEnabled && (
            <div className="mt-6 pt-6 border-t border-border-subtle">
              <div className="bg-forest-50/60 rounded-[var(--radius-md)] border border-forest-100 p-3.5 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <Sparkles className="w-4 h-4 text-forest-600 shrink-0" />
                  <div className="text-xs text-text-secondary">
                    <span className="font-semibold text-text">Explore FreshLoop</span> Use instantaneous demo
                    mode.
                  </div>
                </div>
                <ButtonLink href="/demo" size="sm" variant="secondary" className="text-xs whitespace-nowrap">
                    Explore Demo
                  </ButtonLink>
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
