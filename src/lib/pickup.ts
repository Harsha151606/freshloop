import type { FoodListing, Organization, RescueRequest } from './types';

// The transaction checks the latest data again under lock. Only block steps
// before collection, so participants can still cancel or record a handover.
export function pickupHold(food: FoodListing, rescue: RescueRequest, recipient?: Organization) {
  if (!['accepted', 'pickup_scheduled'].includes(rescue.status)) return null;
  if (
    ['expired', 'cancelled'].includes(food.status) ||
    !(Date.parse(food.safePickupDeadline) > Date.now() && Date.parse(food.expiresAt) > Date.now())
  ) {
    return 'Pickup window closed.';
  }
  if (!recipient?.isVerified || recipient.id !== rescue.recipientOrgId) {
    return 'Recipient verification required.';
  }
  if (food.unit === 'kg' && rescue.quantity > recipient.maxCapacityKg) return 'Recipient capacity changed.';
  if (
    food.storageRequirement !== 'ambient' &&
    !recipient.storageCapabilities.includes(food.storageRequirement)
  ) {
    return 'Required storage unavailable.';
  }
  return null;
}
