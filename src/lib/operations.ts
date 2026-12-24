import { useRef, useState } from 'react';
import { createClient } from '@/utils/supabase/client';
import { demoEnabled } from '@/utils/supabase/config';
import { addFoodListing, createRescueRequest, updateRescueStatus } from './store';
import { refreshWorkspace } from './live-data';

type Result = { error?: string; committed?: boolean };
type Post = Parameters<typeof addFoodListing>[0];
type Claim = Parameters<typeof createRescueRequest>[0];

async function write(name: string, args: Record<string, unknown>): Promise<Result> {
  const { error } = await createClient().rpc(name, args);
  if (error) {
    if (error.code === '23505') return { error: 'This rescue is already active.' };
    if (error.code === '42501')
      return {
        error: 'Action unavailable. Check your permissions, organization verification and pickup window.',
      };
    if (error.code === '22023')
      return { error: 'Check quantity, availability, storage and dates, then try again.' };
    return { error: 'Unable to confirm the change. Refresh before retrying.' };
  }
  try {
    await refreshWorkspace(name);
    return {};
  } catch {
    return { committed: true, error: 'Saved. Reload to view the latest data.' };
  }
}

export async function publishListing(food: Post): Promise<Result> {
  if (demoEnabled) {
    addFoodListing(food);
    return {};
  }
  return write('post_listing', {
    p_food_name: food.foodName,
    p_category: food.category,
    p_quantity: food.quantity,
    p_unit: food.unit,
    p_prepared_at: food.preparedAt,
    p_expires_at: food.expiresAt,
    p_deadline: food.safePickupDeadline,
    p_area: food.pickupArea,
    p_storage: food.storageRequirement,
    p_allergens: food.allergens,
    p_description: food.description,
  });
}

export async function claimListing(input: Claim): Promise<Result> {
  if (demoEnabled) {
    const result = createRescueRequest(input);
    return 'error' in result ? result : {};
  }
  return write('accept_food_listing', { p_listing_id: input.listingId, p_quantity: input.quantity });
}

export async function advanceRescue(...args: Parameters<typeof updateRescueStatus>): Promise<Result> {
  const [id, status, details] = args;
  if (demoEnabled) {
    return updateRescueStatus(...args) ? {} : { error: 'This rescue cannot be updated.' };
  }
  return write('advance_rescue', {
    p_id: id,
    p_status: status,
    p_reason: details?.cancellationReason ?? null,
  });
}

export function useOperation() {
  const locked = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function run(operation: () => Promise<Result>) {
    if (locked.current) return false;
    locked.current = true;
    setError('');
    setPending(true);
    try {
      const result = await operation();
      if (result.committed) {
        window.location.reload();
        return false;
      }
      if (result.error) setError(result.error);
      return !result.error;
    } catch {
      setError('Could not confirm the change. Refresh before retrying.');
      return false;
    } finally {
      locked.current = false;
      setPending(false);
    }
  }
  return { run, pending, error, clearError: () => setError('') };
}

export async function reviewOrganization(id: string, verified: boolean, form: FormData): Promise<Result> {
  if (demoEnabled) return { error: 'Organization reviews require a live administrator account.' };
  return write('review_organization', {
    p_org: id,
    p_verified: verified,
    p_capacity: Number(form.get('capacity')),
    p_storage: form.getAll('storage'),
    p_area: form.get('area'),
    p_city: form.get('city'),
  });
}
