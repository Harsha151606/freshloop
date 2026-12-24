import { createClient } from '@/utils/supabase/client';
import type { AppState, DemoUser, FoodListing, ImpactRecord, Organization, RescueRequest } from './types';
import { getState, replaceSnapshot } from './store';

// Only select fields displayed by the dashboard. RLS limits rows before paging.
const fields = {
  food_listings:
    'id,donorId:donor_id,organizationId:organization_id,foodName:food_name,category,quantity,unit,availableQuantity:available_quantity,preparedAt:prepared_at,receivedAt:received_at,expiresAt:expires_at,safePickupDeadline:safe_pickup_deadline,pickupArea:pickup_area,storageRequirement:storage_requirement,allergens,description,status,createdAt:created_at,updatedAt:updated_at',
  rescue_requests:
    'id,listingId:listing_id,recipientId:recipient_id,recipientOrgId:recipient_org_id,quantity,status,matchScore:match_score,matchExplanation:match_explanation,acceptedAt:accepted_at,pickupScheduledAt:pickup_scheduled_at,collectedAt:collected_at,deliveredAt:delivered_at,cancelledAt:cancelled_at,cancellationReason:cancellation_reason,volunteerId:volunteer_id,createdAt:created_at,updatedAt:updated_at',
  organizations:
    'id,name,type,area,city,categories,storageCapabilities:storage_capabilities,maxCapacityKg:max_capacity_kg,operatingHours:operating_hours,isVerified:is_verified',
  impact_records:
    'id,rescueRequestId:rescue_request_id,listingId:listing_id,donorOrgId:donor_org_id,recipientOrgId:recipient_org_id,foodName:food_name,category,quantity,unit,quantityKg:quantity_kg,estimatedMeals:estimated_meals,estimatedCO2SavedKg:estimated_co2_saved_kg,completedAt:completed_at',
};

async function readRows<T extends { id: string }>(table: keyof typeof fields, signal: AbortSignal) {
  const rows: T[] = [];
  const db = createClient();
  const size = 250;
  for (;;) {
    let query = db.from(table).select(fields[table]).order('id').limit(size);
    if (rows.length) query = query.gt('id', rows[rows.length - 1].id);
    const { data, error } = await query.abortSignal(signal);
    if (error || !data) throw new Error('Dashboard data unavailable');
    rows.push(...(data as unknown as T[]));
    if (data.length < size) return rows;
  }
}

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
    const snapshotBefore = getState();
    const loadAll = !changed || !snapshotBefore.isInitialized;
    const [foodListings, rescueRequests, organizations, impactRecords] = await Promise.all([
      loadAll || changed !== 'review_organization'
        ? readRows<FoodListing>('food_listings', signal)
        : snapshotBefore.foodListings,
      loadAll || changed === 'accept_food_listing' || changed === 'advance_rescue'
        ? readRows<RescueRequest>('rescue_requests', signal)
        : snapshotBefore.rescueRequests,
      loadAll || changed === 'review_organization'
        ? readRows<Organization>('organizations', signal)
        : snapshotBefore.organizations,
      loadAll || changed === 'advance_rescue'
        ? readRows<ImpactRecord>('impact_records', signal)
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
    current.controller = undefined;
    replaceSnapshot(snapshot);
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  }
}
