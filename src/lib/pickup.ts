import { quantityInKg, timingError } from './food-validation';
import type { FoodListing, Organization, RescueRequest } from './types';

// The transaction checks the latest data again under lock. Only block steps
// before collection, so participants can still cancel or record a handover.
export function pickupHold(food: FoodListing, rescue: RescueRequest, recipient?: Organization, now = Date.now()) {
  if (!['accepted', 'pickup_scheduled'].includes(rescue.status)) return null;
  if (
    ['expired', 'cancelled'].includes(food.status) ||
    timingError(food, now)
  ) {
    return 'Pickup window closed.';
  }
  if (!recipient?.isVerified || recipient.id !== rescue.recipientOrgId) {
    return 'Recipient verification required.';
  }
  if ((quantityInKg(food, rescue.quantity) ?? Infinity) > recipient.maxCapacityKg) return 'Recipient capacity changed.';
  if (
    food.storageRequirement !== 'ambient' &&
    !recipient.storageCapabilities.includes(food.storageRequirement)
  ) {
    return 'Required storage unavailable.';
  }
  return null;
}
