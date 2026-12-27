import type { SupabaseClient } from '@supabase/supabase-js';
import type { AppState, FoodListing, RescueRequest } from './types';
import { isAppState } from './state-validation';
import { listingError, inventoryQuantity } from './food-validation';

type Row = Record<string, unknown>;
const numberFields = new Set(['quantity', 'availableQuantity', 'weightPerUnitKg', 'maxCapacityKg', 'matchScore', 'quantityKg', 'estimatedMeals', 'estimatedCO2SavedKg']);
function fromRow(row: Row): Row {
  const result: Row = {};
  for (const [key, value] of Object.entries(row)) {
    const name = key === 'estimated_co2_saved_kg' ? 'estimatedCO2SavedKg' : key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
    result[name] = numberFields.has(name) && value !== null ? Number(value) : value;
  }
  return result;
}
const message = (error: {message: string} | null) => { if (error) throw new Error(error.message); };
export type NewListing = Omit<FoodListing, 'id' | 'createdAt' | 'updatedAt' | 'status' | 'availableQuantity'>;
export interface ClaimInput { listingId: string; recipientId: string; recipientOrgId: string; quantity: number; matchScore: number; matchExplanation: string }

/** Uses the signed-in client's RLS permissions; never a service-role key. */
export function createWorkflowGateway(client: SupabaseClient) {
  async function rows(table: string): Promise<Row[]> {
    const result: Row[] = [];
    const signal = AbortSignal.timeout(15_000);
    const ids = new Set<string>();
    let total: number | undefined;
    // A server can enforce a smaller page size than the requested 500 rows.
    // Advance by rows actually received and reject partial or overlapping reads.
    do {
      const offset = result.length;
      const {data, error, count} = await client.from(table).select('*', {count:'exact'})
        .order('id').range(offset, offset + 499).abortSignal(signal);
      message(error);
      if (!Array.isArray(data)) throw new Error('No data returned from the server.');
      if (count === null || !Number.isSafeInteger(count) || count < 0) {
        throw new Error('Missing record count. Refresh to retry.');
      }
      if (count > 10_000) throw new Error('This account exceeds the dashboard record limit. Narrowing the server query is required.');
      total ??= count;
      if (total !== count || offset + data.length > count || (!data.length && offset < count)) {
        throw new Error('Records changed or a page was missing. Refresh to retry.');
      }
      for (const row of data) {
        if (!row || typeof row.id !== 'string' || !row.id || ids.has(row.id)) {
          throw new Error('A page contained invalid or repeated records. Refresh to retry.');
        }
        ids.add(row.id);
        result.push(fromRow(row));
      }
    } while (result.length < total);
    return result;
  }
  return {
    async snapshot(): Promise<AppState> {
      const [users, organizations, foodListings, rescueRequests, pickupAssignments, impactRecords] = await Promise.all(
        ['users', 'organizations', 'food_listings', 'rescue_requests', 'pickup_assignments', 'impact_records'].map(rows));
      const state = {
        currentUser: null, isInitialized: true, lastUpdated: new Date().toISOString(),
        users: users.map(u => ({...u, organizationId: u.organizationId ?? '', isDemo: false})),
        organizations, foodListings: foodListings.map(l => ({...l, description: l.description ?? '', weightPerUnitKg: l.weightPerUnitKg ?? undefined})),
        rescueRequests, pickupAssignments: pickupAssignments.map(p => ({...p, notes: p.notes ?? ''})), impactRecords,
      };
      if (!isAppState(state)) throw new Error('The server returned invalid workflow data. Check the database migrations.');
      return state;
    },
    async postListing(listing: NewListing): Promise<void> {
      const invalid = listingError(listing);
      if (invalid) throw new Error(invalid);
      const {error} = await client.from('food_listings').insert({
        donor_id: listing.donorId, organization_id: listing.organizationId, food_name: listing.foodName,
        category: listing.category, quantity: listing.quantity, available_quantity: listing.quantity, unit: listing.unit,
        weight_per_unit_kg: listing.unit === 'kg' ? 1 : listing.weightPerUnitKg,
        prepared_at: listing.preparedAt, received_at: listing.receivedAt, expires_at: listing.expiresAt,
        safe_pickup_deadline: listing.safePickupDeadline, pickup_area: listing.pickupArea,
        storage_requirement: listing.storageRequirement, allergens: listing.allergens, description: listing.description, status: 'posted',
      }).abortSignal(AbortSignal.timeout(15_000));
      message(error);
    },
    async claim(input: ClaimInput): Promise<void> {
      if (!inventoryQuantity(input.quantity)) throw new Error('Enter a finite positive quantity.');
      const {data, error} = await client.rpc('accept_food_listing', {
        p_listing_id: input.listingId, p_quantity: input.quantity, p_recipient_id: input.recipientId,
        p_recipient_org_id: input.recipientOrgId, p_match_score: input.matchScore, p_match_explanation: input.matchExplanation,
      }).abortSignal(AbortSignal.timeout(15_000));
      message(error);
      if (data?.success !== true) throw new Error('The server did not confirm the claim.');
    },
    async transition(id: string, status: RescueRequest['status'], extra?: {volunteerId?: string; cancellationReason?: string}): Promise<void> {
      const {data, error} = await client.rpc('transition_rescue', {
        p_rescue_id: id, p_status: status, p_volunteer_id: extra?.volunteerId ?? null, p_reason: extra?.cancellationReason ?? null,
      }).abortSignal(AbortSignal.timeout(15_000));
      message(error);
      if (data?.id !== id || data?.status !== status) throw new Error('The server did not confirm the status change.');
    },
  };
}
