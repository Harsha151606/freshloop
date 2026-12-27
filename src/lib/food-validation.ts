import type { FoodListing, RescueStatus } from './types';
import { getSafeNow } from './utils';

export const FOOD_CATEGORIES = ['prepared_meals', 'bakery', 'dairy', 'produce', 'packaged', 'beverages', 'frozen', 'other'] as const;
export const STORAGE_REQUIREMENTS = ['ambient', 'refrigerated', 'frozen', 'hot_holding'] as const;
export const FOOD_UNITS = ['kg', 'litres', 'portions', 'pieces', 'packs'] as const;
export function positiveQuantity(value: number): boolean {
  return Number.isFinite(value) && value > 0 && value <= 1_000_000;
}
export function inventoryQuantity(value: number): boolean {
  return positiveQuantity(value) && Number(value.toFixed(2)) === value;
}
export function quantityInKg(listing: Pick<FoodListing, 'unit' | 'weightPerUnitKg'>, quantity: number): number | null {
  const factor = listing.unit === 'kg' ? 1 : listing.weightPerUnitKg;
  if (!inventoryQuantity(quantity) || factor === undefined || !positiveQuantity(factor)
      || Number(factor.toFixed(6)) !== factor) return null;
  // Match SQL decimal multiplication. Valid products use at most 15 integer digits at this scale.
  const scaled = Math.round(quantity * 100) * Math.round(factor * 1e6);
  return scaled <= 1e14 ? scaled / 1e8 : null;
}
// Date.parse can roll an impossible day into the next month. Check the supplied
// calendar date before converting offsets so a valid local leap day stays valid.
export function validTimestamp(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const parts = /^(\d{4})-(\d{2})-(\d{2})(?:[Tt ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:[Zz]|[+-]\d{2}:?\d{2})?)?$/.exec(value);
  if (!parts || !Number.isFinite(Date.parse(value))) return false;
  const year = Number(parts[1]), month = Number(parts[2]), day = Number(parts[3]);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1];
}
export function timingError(listing: Pick<FoodListing, 'expiresAt' | 'safePickupDeadline'>, now = getSafeNow()): string | null {
  if (!validTimestamp(listing.expiresAt) || !validTimestamp(listing.safePickupDeadline)) return 'Valid expiry and pickup dates are required.';
  const expires = Date.parse(listing.expiresAt);
  const pickup = Date.parse(listing.safePickupDeadline);
  if (pickup > expires) return 'Pickup deadline must not be after expiry.';
  if (expires <= now) return 'This listing has expired.';
  if (pickup <= now) return 'The safe pickup deadline has passed.';
  return null;
}
export function claimError(listing: FoodListing, now = getSafeNow()): string | null {
  if (!['posted', 'partially_claimed'].includes(listing.status)) return 'This listing is no longer available.';
  if (!inventoryQuantity(listing.quantity) || !inventoryQuantity(listing.availableQuantity) || listing.availableQuantity > listing.quantity) return 'No valid inventory is available.';
  if (quantityInKg(listing, listing.availableQuantity) === null) return 'A measured weight per unit is required.';
  return timingError(listing, now);
}
export function listingError(listing: Omit<FoodListing, 'id' | 'createdAt' | 'updatedAt' | 'status' | 'availableQuantity'>): string | null {
  if (!listing.foodName.trim() || !listing.pickupArea.trim() || !listing.donorId || !listing.organizationId) return 'Food name, pickup area and owner are required.';
  if (!FOOD_CATEGORIES.includes(listing.category) || !STORAGE_REQUIREMENTS.includes(listing.storageRequirement)) return 'Invalid food category or storage requirement.';
  if (!(FOOD_UNITS as readonly string[]).includes(listing.unit)) return 'Unsupported quantity unit.';
  if (!inventoryQuantity(listing.quantity)) return 'Enter a positive quantity up to 1,000,000 with at most two decimal places.';
  if (quantityInKg(listing, listing.quantity) === null) return 'Enter the measured kilograms per unit.';
  for (const value of [listing.preparedAt, listing.receivedAt]) {
    if (value !== null && (!validTimestamp(value) || Date.parse(value) > getSafeNow())) return 'Preparation or receipt time must be a valid past time.';
  }
  return timingError(listing);
}
const transitions: Record<RescueStatus, readonly RescueStatus[]> = {
  pending: ['accepted', 'cancelled'], accepted: ['pickup_scheduled', 'cancelled'],
  pickup_scheduled: ['collected', 'cancelled'], collected: ['delivered', 'cancelled'],
  delivered: [], cancelled: [],
};
export function validRescueTransition(from: RescueStatus, to: RescueStatus): boolean {
  return from === to || (transitions[from]?.includes(to) ?? false);
}
