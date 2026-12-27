'use client';
import React, { createContext, useContext, useEffect, useState, useCallback, useMemo, useRef, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/utils/supabase/client';
import { getCurrentUser, setAccountScope, setCurrentUser, subscribe } from './store';
import { refreshAccountData } from './operations';
import { profileRole } from './auth-safety';
import type { UserRole } from './types';

export interface AuthUser {
  id: string; email: string; fullName: string; role: UserRole;
  organizationId?: string | null; organizationName?: string | null;
  avatarInitials: string; isDemo: boolean;
}
interface AuthContextType {
  user: AuthUser | null; isLoading: boolean; isDemo: boolean;
  signOut: () => Promise<void>; refreshUser: () => Promise<void>; setDemoUser: (user: AuthUser | null) => void;
}
const AuthContext = createContext<AuthContextType>({user:null,isLoading:true,isDemo:false,signOut:async()=>{},refreshUser:async()=>{},setDemoUser:()=>{}});
function demoUser(demo = getCurrentUser()): AuthUser | null {
  return demo && demo.isDemo !== false ? {id:demo.id,email:demo.email,fullName:demo.name,role:demo.role,
    organizationId:demo.organizationId,avatarInitials:demo.avatarInitials,isDemo:true} : null;
}
export function AuthProvider({children}: {children:React.ReactNode}) {
  const [user,setUser] = useState<AuthUser|null>(null);
  const [isLoading,setIsLoading] = useState(true);
  const supabase = useMemo(()=>createClient(),[]);
  // Demo identity and demo mutations must follow the same shared snapshot in every tab.
  // Remote account identity continues to come only from the authentication provider.
  const storedUser = useSyncExternalStore(subscribe, getCurrentUser, () => null);
  const activeUser = useMemo(() => user?.isDemo ? demoUser(storedUser) : user, [user,storedUser]);
  const generation = useRef(0);
  const router = useRouter();
  const activate = useCallback((next: AuthUser|null) => {
    setAccountScope(next && !next.isDemo ? next.id : null);
    setCurrentUser(next ? {id:next.id,name:next.fullName,email:next.email,role:next.role,
      organizationId:next.organizationId || '',organizationName:next.organizationName,avatarInitials:next.avatarInitials,isDemo:next.isDemo} : null);
    setUser(next); setIsLoading(false);
    if (next && !next.isDemo) void refreshAccountData();
  },[]);
  const refreshUser = useCallback(async()=>{
    const revision = ++generation.current;
    try {
      if (supabase) {
        const {data:{user:sbUser},error} = await supabase.auth.getUser();
        if (revision !== generation.current) return;
        if (!error && sbUser) {
          const {data:profile} = await supabase.from('profiles').select('*').eq('id',sbUser.id).maybeSingle();
          if (revision !== generation.current) return;
          const meta = sbUser.user_metadata || {};
          const fullName: string = typeof profile?.full_name === 'string' ? profile.full_name : typeof meta.full_name === 'string' ? meta.full_name : sbUser.email?.split('@')[0] || 'User';
          activate({id:sbUser.id,email:sbUser.email || '',fullName,role:profileRole(profile?.role,meta.role),
            organizationId:profile?.organization_id ?? null,organizationName:typeof profile?.organization_name === 'string' ? profile.organization_name : typeof meta.organization_name === 'string' ? meta.organization_name : null,
            avatarInitials:fullName.split(/\s+/).filter(Boolean).slice(0,2).map(s=>s[0]).join('').toUpperCase() || 'FL',isDemo:false});
          return;
        }
      }
    } catch { /* Preserve a selected demo only; never trust a cached real account. */ }
    if (revision === generation.current) activate(demoUser());
  },[activate,supabase]);
  useEffect(()=>{
    const revisionGuard = generation;
    // Supabase holds an auth lock during callbacks. Defer database reads outside it.
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const enqueue = () => {
      const timer = setTimeout(()=>{timers.delete(timer);void refreshUser();},0); timers.add(timer);
    };
    enqueue();
    const subscription = supabase?.auth.onAuthStateChange(enqueue).data.subscription;
    return ()=>{revisionGuard.current++;timers.forEach(clearTimeout);subscription?.unsubscribe();};
  },[refreshUser,supabase]);
  const signOut = useCallback(async()=>{
    generation.current++;
    if (supabase && user && !user.isDemo) {
      const {error} = await supabase.auth.signOut({scope:'local'});
      if (error) throw new Error('Sign-out failed. Please retry when the connection is available.');
    }
    generation.current++;activate(null);router.push('/login');
  },[supabase,user,activate,router]);
  const setDemoUser = useCallback((next:AuthUser|null)=>{
    generation.current++;
    activate(next ? {...next,isDemo:true} : null);
  },[activate]);
  return <AuthContext.Provider value={{user:activeUser,isLoading,isDemo:user?.isDemo ?? false,signOut,refreshUser,setDemoUser}}>{children}</AuthContext.Provider>;
}
export function useAuth() { return useContext(AuthContext); }
