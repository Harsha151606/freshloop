import type { AppState } from './types';
import { FOOD_CATEGORIES, STORAGE_REQUIREMENTS, FOOD_UNITS, validTimestamp as date } from './food-validation';
const object = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const strings = (x: unknown): x is string[] => Array.isArray(x) && x.every(v=>typeof v==='string');
const fields = (x: Record<string, unknown>, names: string[]) => names.every(k=>typeof x[k]==='string');
const numeric = (x:unknown) => typeof x==='number' && Number.isFinite(x) && x>=0;
const nullableDate = (x:unknown) => x===null || date(x);
const nullableString = (x:unknown) => x===null || typeof x==='string';
const oneOf = (x: unknown, values: readonly string[]) => typeof x==='string' && values.includes(x);
const user = (x:unknown) => object(x) && fields(x,['id','name','email','organizationId','avatarInitials']) && oneOf(x.role,['donor','recipient','volunteer','admin']);
const organization = (x:unknown) => object(x) && fields(x,['id','name','address','area','city','contactPhone','operatingHours']) &&
 oneOf(x.type,['restaurant','grocery','caterer','hostel','ngo','community_kitchen','food_bank']) && strings(x.categories) && strings(x.storageCapabilities) && numeric(x.maxCapacityKg) && typeof x.isVerified==='boolean';
const food = (x:unknown) => object(x) && fields(x,['id','donorId','organizationId','foodName','pickupArea','description']) &&
 oneOf(x.category,FOOD_CATEGORIES) && oneOf(x.storageRequirement,STORAGE_REQUIREMENTS) && oneOf(x.unit,FOOD_UNITS) &&
 typeof x.quantity==='number' && x.quantity>0 && numeric(x.quantity) && numeric(x.availableQuantity) && Number(x.availableQuantity)<=x.quantity &&
 date(x.expiresAt) && date(x.safePickupDeadline) && date(x.createdAt) && date(x.updatedAt) && strings(x.allergens) &&
 nullableDate(x.preparedAt) && nullableDate(x.receivedAt) &&
 (x.weightPerUnitKg===undefined || (numeric(x.weightPerUnitKg) && Number(x.weightPerUnitKg)>0)) &&
 oneOf(x.status,['draft','posted','partially_claimed','fully_claimed','expired','cancelled']);
const rescue = (x:unknown) => object(x) && fields(x,['id','listingId','recipientId','recipientOrgId','matchExplanation']) && numeric(x.quantity) && Number(x.quantity)>0 && numeric(x.matchScore) && Number(x.matchScore)<=100 &&
 oneOf(x.status,['pending','accepted','pickup_scheduled','collected','delivered','cancelled']) && date(x.createdAt) && date(x.updatedAt) &&
 ['acceptedAt','pickupScheduledAt','collectedAt','deliveredAt','cancelledAt'].every(k=>nullableDate(x[k])) && nullableString(x.volunteerId) && nullableString(x.cancellationReason);
const pickup = (x:unknown) => object(x) && fields(x,['id','rescueRequestId','volunteerId','notes']) && date(x.scheduledPickupTime) && date(x.createdAt) && nullableDate(x.actualPickupTime) && nullableDate(x.deliveryTime) && oneOf(x.status,['assigned','en_route','picked_up','delivered','cancelled']);
const impact = (x:unknown) => object(x) && fields(x,['id','rescueRequestId','listingId','donorOrgId','recipientOrgId','foodName']) && oneOf(x.category,FOOD_CATEGORIES) && ['quantityKg','estimatedMeals','estimatedCO2SavedKg'].every(k=>numeric(x[k])) && date(x.completedAt);
export function isAppState(value:unknown): value is AppState {
 if (!object(value) || value.isInitialized!==true || !date(value.lastUpdated) || !(value.currentUser===null || user(value.currentUser))) return false;
 const schemas: Record<string,(v:unknown)=>boolean>={users:user,organizations:organization,foodListings:food,rescueRequests:rescue,pickupAssignments:pickup,impactRecords:impact};
 return Object.entries(schemas).every(([key,check])=>Array.isArray(value[key]) && value[key].every(check));
}
