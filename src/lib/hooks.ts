'use client';

import { useSyncExternalStore, useState, useEffect } from 'react';
import {
  getState,
  getPersistenceWarning,
  subscribe,
  getCurrentUser,
  getFoodListings,
  getRescueRequests,
  getImpactRecords,
  getOrganizations,
  getPickupAssignments,
  getUsers,
} from './store';
import type { AppState } from './types';

// Hook to subscribe to store changes
function useStoreData<T>(selector: () => T): T {
  return useSyncExternalStore(subscribe, selector, selector);
}

export function useCurrentUser() {
  return { user: useStoreData(getCurrentUser) };
}

export function useFoodListings() {
  return useStoreData(getFoodListings);
}

export function useRescueRequests() {
  return useStoreData(getRescueRequests);
}

export function useImpactRecords() {
  return useStoreData(getImpactRecords);
}

export function useOrganizations() {
  return useStoreData(getOrganizations);
}

export function usePickupAssignments() {
  return useStoreData(getPickupAssignments);
}

export function useUsers() {
  return useStoreData(getUsers);
}

export function useAppState(): AppState {
  return useStoreData(getState);
}

const emptySubscribe = () => () => {};

// Client-side mounted check (React 19 safe without cascading render)
export function useMounted(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}

export function usePersistenceWarning() {
  return useStoreData(getPersistenceWarning);
}

export function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const refresh = () => setNow(Date.now());
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, []);
  return now;
}
