'use client';

import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { createClient } from '@/utils/supabase/client';
import { demoEnabled } from '@/utils/supabase/config';
import { closeWorkspace, openWorkspace, refreshWorkspace } from './live-data';
import { getCurrentUser, setCurrentUser, subscribe } from './store';
import { accountAction } from './account-client';
import type { UserRole } from './types';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  organizationId?: string | null;
  organizationName?: string | null;
  avatarInitials: string;
  isDemo: boolean;
}

const AuthContext = createContext<{
  user: AuthUser | null;
  isLoading: boolean;
  isDemo: boolean;
  signOut: () => Promise<void>;
} | null>(null);

export function AuthProvider({ profile, children }: { profile: AuthUser | null; children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const leaving = useRef(false);
  const pendingLogout = useRef(false);
  const channel = useRef<BroadcastChannel | null>(null);
  function leave() {
    if (leaving.current) return;
    leaving.current = true;
    closeWorkspace();
    window.location.replace('/login');
  }

  useEffect(() => {
    let active = true;
    if (demoEnabled) {
      const syncDemo = () => {
        if (!active) return;
        const demo = getCurrentUser();
        setUser(demo ? { ...demo, fullName: demo.name, isDemo: true } : null);
        setLoading(false);
      };
      const unsubscribe = subscribe(syncDemo);
      queueMicrotask(syncDemo);
      return () => {
        active = false;
        unsubscribe();
      };
    }
    if (!profile) return;
    const db = createClient();
    const events = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('freshloop:session');
    channel.current = events;
    if (events)
      events.onmessage = ({ data }) => {
        if (active && data === profile.id) leave();
      };
    const {
      data: { subscription },
    } = db.auth.onAuthStateChange((event, session) => {
      if (
        event === 'SIGNED_OUT' ||
        (event === 'INITIAL_SESSION' && !session) ||
        (session && session.user.id !== profile.id)
      ) {
        active = false;
        leave();
      }
    });
    let lastRefresh = Date.now();
    const access = new AbortController();
    let checking = false;
    const refresh = async () => {
      if (!active || checking || document.hidden) return;
      const inventoryDue = Date.now() - lastRefresh >= 30000;
      if (!inventoryDue && profile.role !== 'admin') return;
      checking = true;
      try {
        // Props from a shared App Router layout can outlive a role or membership.
        // Recheck the current account before reusing any workspace data.
        const { data: membership, error } = await db
          .from('profiles')
          .select('id,role,organization_id')
          .eq('id', profile.id)
          .abortSignal(AbortSignal.any([access.signal, AbortSignal.timeout(10000)]))
          .maybeSingle();
        if (!active) return;
        if (error) throw new Error('Membership refresh failed');
        if (
          !membership ||
          membership.role !== profile.role ||
          membership.organization_id !== (profile.organizationId ?? null)
        ) {
          active = false;
          closeWorkspace();
          setUser(null);
          window.location.replace('/dashboard');
          return;
        }
        if (inventoryDue) {
          await refreshWorkspace();
          lastRefresh = Date.now();
        }
      } catch {
        if (active) setError('Could not refresh the dashboard. Reload to see current inventory.');
      } finally {
        checking = false;
      }
    };
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener('pageshow', handlePageShow);
    void openWorkspace({
      ...profile,
      name: profile.fullName,
      organizationId: profile.organizationId || '',
    })
      .then(() => {
        if (!active) return;
        setUser(profile);
        setLoading(false);
        window.addEventListener('focus', refresh);
        document.addEventListener('visibilitychange', refresh);
      })
      .catch(() => {
        if (active) setError('Could not load your dashboard. Check your connection and try again.');
      });
    return () => {
      active = false;
      access.abort();
      subscription.unsubscribe();
      events?.close();
      channel.current = null;
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      closeWorkspace();
    };
  }, [profile]);

  async function signOut() {
    if (pendingLogout.current || leaving.current) return;
    if (demoEnabled) {
      setCurrentUser(null);
      window.location.replace('/demo');
      return;
    }
    pendingLogout.current = true;
    try {
      if ((await accountAction({ action: 'logout' })) !== 'signed-out') throw new Error();
      channel.current?.postMessage(profile?.id);
      leave();
    } catch {
      pendingLogout.current = false;
      setError('Sign out failed. Please try again.');
    }
  }

  if (error)
    return (
      <main role="alert" className="space-y-5 text-center p-10">
        <p>{error}</p>
        <button className="underline mr-6" onClick={() => window.location.reload()}>
          Reload
        </button>
        <button className="underline" onClick={signOut}>
          Sign out
        </button>
      </main>
    );

  return (
    <AuthContext.Provider value={{ user, isLoading: loading, isDemo: demoEnabled, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('Missing dashboard auth provider');
  return context;
}
