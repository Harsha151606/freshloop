import { createClient } from '@/utils/supabase/client';
import type { AppState, DemoUser, FoodListing, ImpactRecord, Organization, RescueRequest } from './types';
import { isAppState } from './state-validation';
import { getState, replaceSnapshot } from './store';

import { createWorkflowGateway } from './workflow-gateway';

let current: { account: DemoUser; controller?: AbortController } | null = null;

export function closeWorkspace() {
  current?.controller?.abort();
  current = null;
  replaceSnapshot(null);
}

export async function openWorkspace(account: DemoUser) {
  closeWorkspace();
  current = { account };
  await refreshWorkspace();
}

// A mutation only invalidates tables it changes. Explicit refreshes and tab
// refocus still request a complete, independently authorized snapshot.
export async function refreshWorkspace(changed?: string) {
  if (!current) return;
  if (current.controller && !current.controller.signal.aborted) changed = undefined;
  current.controller?.abort();
  const controller = new AbortController();
  current.controller = controller;
  const { account } = current;
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]);
  try {
    const { rows } = createWorkflowGateway(createClient());
    const snapshotBefore = getState();
    const loadAll = !changed || !snapshotBefore.isInitialized;
    const [foodListings, rescueRequests, organizations, impactRecords] = await Promise.all([
      loadAll || changed !== 'review_organization'
        ? rows<FoodListing>('food_listings', signal)
        : snapshotBefore.foodListings,
      loadAll || changed === 'accept_food_listing' || changed === 'advance_rescue'
        ? rows<RescueRequest>('rescue_requests', signal)
        : snapshotBefore.rescueRequests,
      loadAll || changed === 'review_organization'
        ? rows<Organization>('organizations', signal)
        : snapshotBefore.organizations,
      loadAll || changed === 'advance_rescue'
        ? rows<ImpactRecord>('impact_records', signal)
        : snapshotBefore.impactRecords,
    ]);
    if (controller.signal.aborted) return;
    const snapshot: AppState = {
      currentUser: account,
      users: [],
      pickupAssignments: [],
      organizations,
      foodListings:
        foodListings === snapshotBefore.foodListings
          ? foodListings
          : foodListings.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      rescueRequests:
        rescueRequests === snapshotBefore.rescueRequests
          ? rescueRequests
          : rescueRequests.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      impactRecords:
        impactRecords === snapshotBefore.impactRecords
          ? impactRecords
          : impactRecords.sort((a, b) => b.completedAt.localeCompare(a.completedAt)),
      isInitialized: true,
      lastUpdated: new Date().toISOString(),
    };
    if (!isAppState(snapshot)) throw new Error('Invalid workspace data. Refresh to retry.');
    current.controller = undefined;
    replaceSnapshot(snapshot);
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  }
}
