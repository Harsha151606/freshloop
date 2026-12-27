import type { SupabaseClient } from '@supabase/supabase-js';
import type { AppState, FoodListing, RescueRequest } from './types';
import { isAppState } from './state-validation';
import { listingError, inventoryQuantity } from './food-validation';

// Only select fields displayed by the dashboard. RLS limits rows before paging.
const fields = {
  food_listings:
    'id,donorId:donor_id,organizationId:organization_id,foodName:food_name,category,quantity,unit,weightPerUnitKg:weight_per_unit_kg,availableQuantity:available_quantity,preparedAt:prepared_at,receivedAt:received_at,expiresAt:expires_at,safePickupDeadline:safe_pickup_deadline,pickupArea:pickup_area,storageRequirement:storage_requirement,allergens,description,status,createdAt:created_at,updatedAt:updated_at',
  rescue_requests:
    'id,listingId:listing_id,recipientId:recipient_id,recipientOrgId:recipient_org_id,quantity,status,matchScore:match_score,matchExplanation:match_explanation,acceptedAt:accepted_at,pickupScheduledAt:pickup_scheduled_at,collectedAt:collected_at,deliveredAt:delivered_at,cancelledAt:cancelled_at,cancellationReason:cancellation_reason,volunteerId:volunteer_id,createdAt:created_at,updatedAt:updated_at',
  organizations:
    'id,name,type,area,city,categories,storageCapabilities:storage_capabilities,maxCapacityKg:max_capacity_kg,operatingHours:operating_hours,isVerified:is_verified',
  impact_records:
    'id,rescueRequestId:rescue_request_id,listingId:listing_id,donorOrgId:donor_org_id,recipientOrgId:recipient_org_id,foodName:food_name,category,quantity,unit,quantityKg:quantity_kg,estimatedMeals:estimated_meals,estimatedCO2SavedKg:estimated_co2_saved_kg,completedAt:completed_at',
};

type Row = Record<string, unknown>;
const numberFields = new Set(['quantity', 'availableQuantity', 'weightPerUnitKg', 'maxCapacityKg', 'matchScore', 'quantityKg', 'estimatedMeals', 'estimatedCO2SavedKg']);
function fromRow(row: Row): Row {
  const result: Row = {};
  for (const [key, value] of Object.entries(row)) {
    const name = key === 'estimated_co2_saved_kg' ? 'estimatedCO2SavedKg' : key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
    result[name] = numberFields.has(name) && value !== null ? Number(value) : value;
  }
  if (result.description === null) result.description = '';
  if (result.weightPerUnitKg === null) delete result.weightPerUnitKg;
  return result;
}
function check(error: {message: string; code?: string} | null) {
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
}
export type NewListing = Omit<FoodListing, 'id' | 'createdAt' | 'updatedAt' | 'status' | 'availableQuantity'>;
export interface ClaimInput { listingId: string; recipientId: string; recipientOrgId: string; quantity: number; matchScore: number; matchExplanation: string }

/** Uses the signed-in client's RLS permissions; never a service-role key. */
export function createWorkflowGateway(client: SupabaseClient) {
  async function rows<T = Row>(table: keyof typeof fields, signal = AbortSignal.timeout(15_000)): Promise<T[]> {
    const result: Row[] = [];
    const ids = new Set<string>();
    let total: number | undefined;
    // A server can enforce a smaller page size than the requested 250 rows.
    // Advance by rows actually received and reject partial or overlapping reads.
    do {
      const offset = result.length;
      let query = client.from(table).select(fields[table], {count:'exact'}).order('id').limit(250);
      if (offset) query = query.gt('id', result[offset - 1].id);
      const {data, error, count} = await query.abortSignal(signal);
      check(error);
      if (!Array.isArray(data)) throw new Error('No data returned from the server.');
      if (count === null || !Number.isSafeInteger(count) || count < 0) {
        throw new Error('Missing record count. Refresh to retry.');
      }
      if (offset + count > 10_000) throw new Error('This account exceeds the dashboard record limit. Narrowing the server query is required.');
      total ??= count;
      if (total !== offset + count || data.length > count || (!data.length && count > 0)) {
        throw new Error('Records changed or a page was missing. Refresh to retry.');
      }
      for (const row of data as unknown as Row[]) {
        if (!row || typeof row.id !== 'string' || !row.id || ids.has(row.id)) {
          throw new Error('A page contained invalid or repeated records. Refresh to retry.');
        }
        ids.add(row.id);
        result.push(fromRow(row));
      }
    } while (result.length < total);
    return result as T[];
  }
  return {
    rows,
    async snapshot(): Promise<AppState> {
      const [organizations, foodListings, rescueRequests, impactRecords] = await Promise.all([
        rows('organizations'), rows('food_listings'), rows('rescue_requests'), rows('impact_records')
      ]);
      const state = {
        currentUser: null, isInitialized: true, lastUpdated: new Date().toISOString(),
        users: [], organizations, foodListings, rescueRequests, pickupAssignments: [], impactRecords
      };
      if (!isAppState(state)) throw new Error('The server returned invalid workflow data.');
      return state;
    },
    async postListing(listing: NewListing): Promise<void> {
      const invalid = listingError(listing);
      if (invalid) throw new Error(invalid);
      const {data, error} = await client.rpc('post_measured_listing', {
        p_food_name: listing.foodName, p_category: listing.category, p_quantity: listing.quantity,
        p_unit: listing.unit, p_weight_per_unit_kg: listing.unit === 'kg' ? 1 : listing.weightPerUnitKg,
        p_prepared_at: listing.preparedAt, p_expires_at: listing.expiresAt, p_deadline: listing.safePickupDeadline,
        p_area: listing.pickupArea, p_storage: listing.storageRequirement, p_allergens: listing.allergens,
        p_description: listing.description,
      }).abortSignal(AbortSignal.timeout(15_000));
      check(error);
      if (typeof data !== 'string' || !data) throw new Error('The server did not confirm the listing.');
    },
    async claim(input: ClaimInput): Promise<void> {
      if (!inventoryQuantity(input.quantity)) throw new Error('Enter a finite positive quantity.');
      const {data, error} = await client.rpc('accept_food_listing', {
        p_listing_id: input.listingId, p_quantity: input.quantity
      }).abortSignal(AbortSignal.timeout(15_000));
      check(error);
      if (typeof data !== 'string' || !data) throw new Error('The server did not confirm the claim.');
    },
    async transition(id: string, status: RescueRequest['status'], extra?: {volunteerId?: string; cancellationReason?: string}): Promise<void> {
      const response = await client.rpc('advance_rescue', {
        p_id: id, p_status: status, p_reason: extra?.cancellationReason ?? null,
      }).abortSignal(AbortSignal.timeout(15_000));
      check(response.error);
      // The authenticated RPC returns void. The actor comes from the session.
      if (response.status !== 204 || response.data !== null)
        throw new Error('The server did not confirm the status change.');
    },
  };
}
