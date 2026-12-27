// ──────────────────────────────────────────────
// FreshLoop AI — LocalStorage Persistence Store
// ──────────────────────────────────────────────
// Demo data persists locally. Signed-in snapshots stay in memory;
// operations.ts writes through the database gateway and refreshes this store.

import type {
  AppState,
  UserRole,
  DemoUser,
  FoodListing,
  RescueRequest,
  PickupAssignment,
  ImpactRecord,
  Organization,
} from './types';
import {
  seedUsers,
  seedOrganizations,
  createSeedListings,
  createSeedRescues,
  createSeedImpact,
} from './seed-data';
import { generateId, estimateMeals, estimateCO2Saved, getSafeDate } from './utils';
import { claimError, listingError, inventoryQuantity, quantityInKg, timingError, validRescueTransition, validTimestamp } from './food-validation';
import { isPermittedRescueTransition } from './auth-validation';
import { matchRecipients } from './matching-engine';
import { isAppState } from './state-validation';

import { demoEnabled } from '../utils/supabase/config';
const sandbox = () => demoEnabled || process.env.NODE_ENV === 'test' ||
  (typeof window === 'undefined' && process.env.NODE_ENV !== 'production');

const empty: AppState = {
  currentUser: null,
  users: [],
  organizations: [],
  foodListings: [],
  rescueRequests: [],
  pickupAssignments: [],
  impactRecords: [],
  isInitialized: false,
  lastUpdated: '',
};

export function replaceSnapshot(snapshot: AppState | null) {
  accountScope = snapshot?.currentUser?.id ?? null;
  persistenceWarning = '';
  pendingRecovery = null;
  unreadableStorage = false;
  memoryState = snapshot ?? empty;
  notify();
}

let accountScope: string | null = null;
const storeKey = () => accountScope ? `freshloop-account-${accountScope}` : 'freshloop-sandbox-v2';
export function setAccountScope(userId: string | null): void {
  if (accountScope === userId) return;
  accountScope = userId;
  persistenceWarning = '';
  pendingRecovery = null;
  unreadableStorage = false;
  memoryState = null;
  loadState();
  notify();
}

// ── State Initialization ──────────────────────

function getDefaultState(): AppState {
  return {
    currentUser: null,
    users: accountScope ? [] : structuredClone(seedUsers),
    organizations: accountScope ? [] : structuredClone(seedOrganizations),
    foodListings: accountScope ? [] : createSeedListings(),
    rescueRequests: accountScope ? [] : createSeedRescues(),
    pickupAssignments: [],
    impactRecords: accountScope ? [] : createSeedImpact(),
    isInitialized: true,
    lastUpdated: getSafeDate().toISOString(),
  };
}

let memoryState: AppState | null = null;
let persistenceWarning = '';
let unreadableStorage = false;
let pendingRecovery: {key: string; raw: string} | null = null;
export function getPersistenceWarning(): string { return persistenceWarning; }

function loadState(): AppState {
  if (memoryState) return memoryState;
  if (!accountScope && !sandbox()) return empty;

  if (accountScope || typeof window === 'undefined') {
    memoryState = getDefaultState();
    return memoryState;
  }
  try {
    const raw = localStorage.getItem(storeKey());
    if (raw !== null) {
      let parsed: unknown;
      try { parsed = JSON.parse(raw); } catch { /* Retain even truncated JSON. */ }
      if (isAppState(parsed)) {
        memoryState = parsed;
        return memoryState;
      }
      // Saving is blocked until this payload has a recoverable copy.
      pendingRecovery = {key: storeKey(), raw};
    }
  } catch {
    // Do not overwrite an existing payload that could not be read.
    unreadableStorage = true;
  }
  memoryState = getDefaultState();
  saveState(memoryState);
  return memoryState;
}

function saveState(state: AppState): void {
  if (!accountScope && !sandbox()) throw new Error('Local writes disabled outside the sandbox');
  memoryState = state;
  if (accountScope || typeof window === 'undefined') return;
  if (unreadableStorage) {
    persistenceWarning = 'Browser storage could not be read. Changes exist only in this tab. Reload when storage is available to recover saved data.';
    return;
  }
  state.lastUpdated = getSafeDate().toISOString();
  if (pendingRecovery) {
    try {
      localStorage.setItem(`${pendingRecovery.key}:invalid-backup`, pendingRecovery.raw);
      pendingRecovery = null;
    } catch {
      persistenceWarning = 'Saved data is unreadable and could not be backed up. It has been preserved. Changes exist only in this tab until storage becomes available.';
      return;
    }
  }
  try {
    localStorage.setItem(storeKey(), JSON.stringify(state));
    persistenceWarning = '';
  } catch {
    persistenceWarning = 'Browser storage is unavailable. Changes exist only in this tab and may be lost on reload.';
  }
}

// ── Event system for state changes ────────────

type Listener = () => void;
const listeners = new Set<Listener>();

function onStorage(event: StorageEvent): void {
  if (!sandbox() || accountScope || (event.key !== storeKey() && event.key !== null)) return;
  if (event.storageArea && event.storageArea !== localStorage) return;
  memoryState = null;
  pendingRecovery = null;
  unreadableStorage = false;
  persistenceWarning = '';
  notify();
}

export function subscribe(listener: Listener): () => void {
  // One browser event should invalidate a snapshot once, regardless of consumer count.
  if (typeof window !== 'undefined' && !listeners.size) window.addEventListener('storage', onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (typeof window !== 'undefined' && !listeners.size) window.removeEventListener('storage', onStorage);
  };
}

function notify(): void {
  listeners.forEach((fn) => fn());
}

// ── Public API ────────────────────────────────

export function getAccountScope(): string | null { return accountScope; }
export function setDataWarning(scope: string, message: string): void {
  if (accountScope !== scope) return;
  persistenceWarning = message; notify();
}
export function replaceAccountData(scope: string, snapshot: AppState): boolean {
  if (accountScope !== scope) return false;
  if (!isAppState(snapshot)) throw new Error('The server returned an invalid data snapshot.');
  memoryState = {...snapshot, currentUser: loadState().currentUser};
  persistenceWarning = ''; notify(); return true;
}
export function getState(): AppState {
  return loadState();
}

export function resetDemo(): boolean {
  if (!sandbox() || accountScope) throw new Error('Reset is available only in demo mode.');
  const next = getDefaultState();
  // Unlike ordinary demo edits, a destructive reset must commit before changing the UI.
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(storeKey(), JSON.stringify(next));
    } catch {
      persistenceWarning = 'The reset was not saved. Browser storage is unavailable. Changes in this tab may be lost on reload.';
      notify();
      return false;
    }
  }
  pendingRecovery = null;
  unreadableStorage = false;
  persistenceWarning = '';
  memoryState = next;
  notify();
  return true;
}

// ── User / Auth ───────────────────────────────

export function setCurrentUser(user: DemoUser | null): void {
  const state = loadState();
  saveState({...state, currentUser:user});
  notify();
}

export function getCurrentUser(): DemoUser | null {
  return loadState().currentUser;
}

// ── Organizations ─────────────────────────────

export function getOrganizations(): Organization[] {
  return loadState().organizations;
}

let indexed: Organization[] | undefined;
let byId = new Map<string, Organization>();
export function getOrganization(id: string): Organization | undefined {
  if (!id) return undefined;
  const organizations = loadState().organizations;
  if (indexed !== organizations) {
    indexed = organizations;
    byId = new Map(organizations.map((org) => [org.id, org]));
  }
  return byId.get(id);
}

/**
 * Sandbox fixture builder. Live memberships are issued only in PostgreSQL.
 */
export function ensureAccountOrganization(params: {
  userId: string;
  organizationId?: string | null;
  organizationName?: string | null;
  role: UserRole;
}): string | null {
  if (accountScope || !sandbox()) return null;
  if (params.role !== 'donor' && params.role !== 'recipient') return null;

  const organizationId = params.organizationId?.trim() || `account-org-${params.userId}`;
  const state = loadState();
  const existing = state.organizations.find((organization) => organization.id === organizationId);
  if (existing) return organizationId;

  const organization: Organization = {
    id: organizationId,
    name: params.organizationName?.trim() || 'My Organization',
    type: params.role === 'donor' ? 'restaurant' : 'ngo',
    address: 'Not provided',
    area: 'Not provided',
    city: 'Not provided',
    contactPhone: '',
    categories: [],
    storageCapabilities: [],
    maxCapacityKg: 0,
    operatingHours: 'Not specified',
    isVerified: false,
  };

  saveState({
    ...state,
    organizations: [...state.organizations, organization],
  });
  notify();
  return organizationId;
}

export function getRecipientOrgs(): Organization[] {
  return loadState().organizations.filter(
    (o) => o.type === 'ngo' || o.type === 'community_kitchen' || o.type === 'food_bank'
  );
}

export function getDonorOrgs(): Organization[] {
  return loadState().organizations.filter(
    (o) => o.type === 'restaurant' || o.type === 'grocery' || o.type === 'caterer' || o.type === 'hostel'
  );
}

// ── Food Listings ─────────────────────────────

export function getFoodListings(): FoodListing[] {
  return loadState().foodListings;
}

export function getFoodListing(id: string): FoodListing | undefined {
  return loadState().foodListings.find((l) => l.id === id);
}

export function getDonorListings(donorId: string): FoodListing[] {
  return loadState().foodListings.filter((l) => l.donorId === donorId);
}

export function getActiveListings(): FoodListing[] {
  return loadState().foodListings.filter(
    (l) => !claimError(l)
  );
}

export function addFoodListing(
  listing: Omit<FoodListing, 'id' | 'createdAt' | 'updatedAt' | 'status' | 'availableQuantity'>
): FoodListing {
  if (accountScope) throw new Error('Live listings must be saved through the server.');
  const error = listingError(listing);
  if (error) throw new Error(error);
  const state = loadState();
  const actor = state.currentUser;
  if ((typeof window !== 'undefined' && !actor) || (actor && (actor.role !== 'admin' && actor.role !== 'donor' || actor.id !== listing.donorId || actor.organizationId !== listing.organizationId))) throw new Error('Only the owning donor can post a listing.');
  const now = getSafeDate().toISOString();
  const newListing: FoodListing = {
    ...listing,
    id: `listing-${generateId()}`,
    availableQuantity: listing.quantity,
    status: 'posted',
    createdAt: now,
    updatedAt: now,
  };
  saveState({
    ...state,
    foodListings: [newListing, ...state.foodListings],
  });
  notify();
  return newListing;
}

export function updateListingStatus(id: string, status: FoodListing['status']): void {
  if (accountScope) throw new Error('Live inventory must be updated through the server.');
  const state = loadState();
  const now = getSafeDate().toISOString();
  const actor = state.currentUser;
  const listing = state.foodListings.find(item => item.id === id);
  if (!listing || (typeof window !== 'undefined' && !actor)) return;
  if (actor && actor.role !== 'admin' && (actor.role !== 'donor' || actor.id !== listing.donorId
      || actor.organizationId !== listing.organizationId)) return;
  const updated = state.foodListings.map((l) =>
    l.id === id ? { ...l, status, updatedAt: now } : l
  );
  saveState({
    ...state,
    foodListings: updated,
  });
  notify();
}

// ── Rescue Requests ───────────────────────────

export function getRescueRequests(): RescueRequest[] {
  return loadState().rescueRequests;
}

export function getRescueRequest(id: string): RescueRequest | undefined {
  return loadState().rescueRequests.find((r) => r.id === id);
}

export function getRescuesForListing(listingId: string): RescueRequest[] {
  return loadState().rescueRequests.filter((r) => r.listingId === listingId);
}

export function getRescuesForRecipient(recipientId: string): RescueRequest[] {
  return loadState().rescueRequests.filter((r) => r.recipientId === recipientId);
}

export function createRescueRequest(params: {
  listingId: string;
  recipientId: string;
  recipientOrgId: string;
  quantity: number;
  matchScore: number;
  matchExplanation: string;
}): RescueRequest | { error: string } {
  const state = loadState();
  if (accountScope) return {error:'Live claims must be saved through the server.'};
  const listing = state.foodListings.find((l) => l.id === params.listingId);
  const actor = state.currentUser;
  if ((typeof window !== 'undefined' && !actor) || (actor && (!['recipient','admin'].includes(actor.role) || params.recipientId !== actor.id || params.recipientOrgId !== actor.organizationId))) return {error:'Only the receiving account can claim food.'};

  if (!listing) return { error: 'Listing not found.' };
  const unavailable = claimError(listing);
  if (unavailable) return { error: unavailable };
  if (!inventoryQuantity(params.quantity)) {
    return { error: params.quantity <= 0 ? 'Requested quantity must be greater than zero.' : 'Requested quantity must be finite with at most two decimal places.' };
  }
  if (params.quantity > listing.availableQuantity) {
    return { error: `Only ${listing.availableQuantity} ${listing.unit} available.` };
  }

  if (actor) {
    const org = state.organizations.find(o => o.id === actor.organizationId);
    if (!org) return {error:'A recipient organization is required.'};
    const match = matchRecipients({...listing, availableQuantity:params.quantity}, [org])[0];
    if (!match.isEligible) return {error:match.ineligibilityReason ?? 'This organization is ineligible.'};
  }

  // Prevent duplicate active rescues from same recipient for same listing
  const existing = state.rescueRequests.find(
    (r) =>
      r.listingId === params.listingId &&
      r.recipientId === params.recipientId &&
      r.status !== 'cancelled' &&
      r.status !== 'delivered'
  );
  if (existing) {
    return { error: 'You already have an active rescue for this listing.' };
  }

  const now = getSafeDate().toISOString();
  const rescue: RescueRequest = {
    id: `rescue-${generateId()}`,
    listingId: params.listingId,
    recipientId: params.recipientId,
    recipientOrgId: params.recipientOrgId,
    quantity: params.quantity,
    status: 'accepted',
    matchScore: params.matchScore,
    matchExplanation: params.matchExplanation,
    acceptedAt: now,
    pickupScheduledAt: null,
    collectedAt: null,
    deliveredAt: null,
    cancelledAt: null,
    cancellationReason: null,
    volunteerId: null,
    createdAt: now,
    updatedAt: now,
  };

  const remaining = Math.round((listing.availableQuantity - params.quantity) * 100) / 100;
  const newStatus: FoodListing['status'] = remaining <= 0 ? 'fully_claimed' : 'partially_claimed';

  const updatedListings = state.foodListings.map((l) =>
    l.id === listing.id
      ? { ...l, availableQuantity: Math.max(0, remaining), status: newStatus, updatedAt: now }
      : l
  );

  saveState({
    ...state,
    foodListings: updatedListings,
    rescueRequests: [rescue, ...state.rescueRequests],
  });
  notify();
  return rescue;
}

export function updateRescueStatus(
  rescueId: string,
  status: RescueRequest['status'],
  extra?: { cancellationReason?: string; volunteerId?: string; actor?: DemoUser }
): RescueRequest | undefined {
  const state = loadState();
  if (accountScope) return undefined;
  const rescue = state.rescueRequests.find((r) => r.id === rescueId);
  if (!rescue || !validRescueTransition(rescue.status, status)) return undefined;
  if (rescue.status === status) return rescue;
  const actor = state.currentUser ?? (typeof window === 'undefined' ? extra?.actor : undefined);
  if (typeof window !== 'undefined' && !actor) return undefined;
  const sourceListing = state.foodListings.find(l => l.id === rescue.listingId);
  if (extra?.volunteerId && actor && (extra.volunteerId !== actor.id || !['volunteer','admin'].includes(actor.role))) return undefined;
  if (actor && !isPermittedRescueTransition({role: actor.role, currentStatus: rescue.status,
    targetStatus: status, isAssignedVolunteer: rescue.volunteerId === actor.id,
    isListingDonor: sourceListing?.donorId === actor.id, isRecipient: rescue.recipientId === actor.id}).permitted) return undefined;
  if (['pickup_scheduled','collected'].includes(status) && (!sourceListing || timingError(sourceListing) || ['cancelled','expired'].includes(sourceListing.status))) return undefined;
  if (status === 'delivered' && (!sourceListing || !validTimestamp(sourceListing.expiresAt) || Date.parse(sourceListing.expiresAt)<=Date.now())) return undefined;
  if (status === 'delivered' && (!sourceListing || quantityInKg(sourceListing,rescue.quantity) === null)) return undefined;

  const now = getSafeDate().toISOString();
  const updatedRescue: RescueRequest = {
    ...rescue,
    status,
    updatedAt: now,
  };

  let updatedImpactRecords = [...state.impactRecords];
  let updatedListings = [...state.foodListings];

  switch (status) {
    case 'pickup_scheduled':
      updatedRescue.pickupScheduledAt = now;
      if (extra?.volunteerId) updatedRescue.volunteerId = extra.volunteerId;
      break;
    case 'collected':
      updatedRescue.collectedAt = now;
      break;
    case 'delivered':
      updatedRescue.deliveredAt = now;
      // Prevent duplicate impact records for the same rescue
      const alreadyHasImpact = updatedImpactRecords.some((i) => i.rescueRequestId === rescue.id);
      const listing = state.foodListings.find((l) => l.id === rescue.listingId);
      if (listing && !alreadyHasImpact) {
        const impact: ImpactRecord = {
          id: `impact-${generateId()}`,
          rescueRequestId: rescue.id,
          listingId: listing.id,
          donorOrgId: listing.organizationId,
          recipientOrgId: rescue.recipientOrgId,
          foodName: listing.foodName,
          category: listing.category,
          quantity: rescue.quantity,
          unit: listing.unit,
          quantityKg: quantityInKg(listing, rescue.quantity) ?? 0,
          estimatedMeals: estimateMeals(quantityInKg(listing, rescue.quantity) ?? 0, listing.category),
          estimatedCO2SavedKg: estimateCO2Saved(quantityInKg(listing, rescue.quantity) ?? 0),
          completedAt: now,
        };
        updatedImpactRecords = [impact, ...updatedImpactRecords];
      }
      break;
    case 'cancelled':
      // Only restore inventory if it wasn't previously cancelled or delivered
      if (rescue.status !== 'cancelled' && rescue.status !== 'delivered') {
        updatedRescue.cancelledAt = now;
        updatedRescue.cancellationReason = extra?.cancellationReason || 'Cancelled by user';
        if (rescue.status !== 'collected') updatedListings = updatedListings.map((l) => {
          if (l.id !== rescue.listingId) return l;
          const restoredQty = Math.min(l.quantity, Math.round((l.availableQuantity + rescue.quantity) * 100) / 100);
          const restoredStatus: FoodListing['status'] =
            l.status === 'cancelled' || l.status === 'draft' ? l.status :
            l.status === 'expired' || timingError(l) ? 'expired' :
            restoredQty >= l.quantity ? 'posted' : 'partially_claimed';
          return {
            ...l,
            availableQuantity: restoredQty,
            status: restoredStatus,
            updatedAt: now,
          };
        });
      }
      break;
  }

  const updatedRescues = state.rescueRequests.map((r) =>
    r.id === rescueId ? updatedRescue : r
  );

  saveState({
    ...state,
    rescueRequests: updatedRescues,
    pickupAssignments: state.pickupAssignments.map(a => a.rescueRequestId !== rescueId || a.status === 'cancelled' ? a : {
      ...a,
      status: status === 'cancelled' ? 'cancelled' : status === 'collected' ? 'picked_up' : status === 'delivered' ? 'delivered' : a.status,
      actualPickupTime: status === 'collected' ? now : a.actualPickupTime,
      deliveryTime: status === 'delivered' ? now : a.deliveryTime,
    }),
    foodListings: updatedListings,
    impactRecords: updatedImpactRecords,
  });
  notify();
  return updatedRescue;
}

// ── Impact Records ────────────────────────────

export function getImpactRecords(): ImpactRecord[] {
  return loadState().impactRecords;
}

export function getImpactSummary() {
  const records = getImpactRecords();
  return {
    totalRescues: records.length,
    totalFoodKg: records.reduce((sum, r) => sum + r.quantityKg, 0),
    totalMeals: records.reduce((sum, r) => sum + r.estimatedMeals, 0),
    totalCO2Saved: records.reduce((sum, r) => sum + r.estimatedCO2SavedKg, 0),
    byCategory: records.reduce(
      (acc, r) => {
        acc[r.category] = (acc[r.category] || 0) + r.quantityKg;
        return acc;
      },
      {} as Record<string, number>
    ),
    byDonor: records.reduce(
      (acc, r) => {
        acc[r.donorOrgId] = (acc[r.donorOrgId] || 0) + r.quantityKg;
        return acc;
      },
      {} as Record<string, number>
    ),
    byRecipient: records.reduce(
      (acc, r) => {
        acc[r.recipientOrgId] = (acc[r.recipientOrgId] || 0) + r.quantityKg;
        return acc;
      },
      {} as Record<string, number>
    ),
    records,
  };
}

// ── Pickup Assignments ────────────────────────

export function getPickupAssignments(): PickupAssignment[] {
  return loadState().pickupAssignments;
}

export function createPickupAssignment(params: {
  rescueRequestId: string;
  volunteerId: string;
  scheduledPickupTime: string;
  notes: string;
}): PickupAssignment {
  const state = loadState();
  if (accountScope) throw new Error('Live pickups must be scheduled through the server.');
  const rescue = state.rescueRequests.find(r => r.id === params.rescueRequestId);
  const actor = state.currentUser;
  if ((typeof window !== 'undefined' && !actor) || (actor && (!['volunteer','admin'].includes(actor.role) || params.volunteerId !== actor.id))) throw new Error('Only a volunteer can assign their own pickup.');
  if (!rescue || rescue.status !== 'accepted') throw new Error('Rescue is not available for pickup.');
  if (!params.volunteerId.trim() || !validTimestamp(params.scheduledPickupTime) || Date.parse(params.scheduledPickupTime) <= Date.now()) throw new Error('A volunteer and future pickup time are required.');
  const listing = state.foodListings.find(l => l.id === rescue.listingId);
  if (!listing || timingError(listing) || ['draft','cancelled','expired'].includes(listing.status)
    || Date.parse(params.scheduledPickupTime) > Math.min(Date.parse(listing.safePickupDeadline), Date.parse(listing.expiresAt))) throw new Error('Schedule pickup before the safe deadline.');
  if (state.pickupAssignments.some(a => a.rescueRequestId === rescue.id && a.status !== 'cancelled')) throw new Error('A pickup is already assigned.');
  const now = getSafeDate().toISOString();
  const assignment: PickupAssignment = {
    id: `pickup-${generateId()}`,
    rescueRequestId: params.rescueRequestId,
    volunteerId: params.volunteerId,
    scheduledPickupTime: params.scheduledPickupTime,
    actualPickupTime: null,
    deliveryTime: null,
    notes: params.notes,
    status: 'assigned',
    createdAt: now,
  };

  const updatedRescues = state.rescueRequests.map((r) =>
    r.id === params.rescueRequestId
      ? {
          ...r,
          status: 'pickup_scheduled' as const,
          pickupScheduledAt: params.scheduledPickupTime,
          volunteerId: params.volunteerId,
          updatedAt: now,
        }
      : r
  );

  saveState({
    ...state,
    pickupAssignments: [assignment, ...state.pickupAssignments],
    rescueRequests: updatedRescues,
  });
  notify();
  return assignment;
}

export function updatePickupAssignment(
  id: string,
  status: PickupAssignment['status']
): void {
  const state = loadState();
  const assignment = state.pickupAssignments.find((a) => a.id === id);
  if (!assignment || accountScope) return;
  const actor = state.currentUser;
  if ((typeof window !== 'undefined' && !actor) || (actor && actor.role !== 'admin' && actor.id !== assignment.volunteerId)) return;

  if (assignment.status === status) return;
  const allowed: Record<PickupAssignment['status'], PickupAssignment['status'][]> = {
    assigned: ['en_route', 'picked_up', 'cancelled'], en_route: ['picked_up', 'cancelled'], picked_up: ['delivered', 'cancelled'], delivered: [], cancelled: [],
  };
  if (!allowed[assignment.status].includes(status)) return;
  if (status === 'en_route') {
    saveState({...state,pickupAssignments:state.pickupAssignments.map(a => a.id === id ? {...a,status} : a)});
    notify(); return;
  }
  const next = status === 'picked_up' ? 'collected' : status === 'delivered' ? 'delivered' : 'cancelled';
  // The rescue transition updates both records and notifies once.
  updateRescueStatus(assignment.rescueRequestId, next);
}

// ── Users ─────────────────────────────────────

export function getUsers(): DemoUser[] {
  return loadState().users;
}

export function getUser(id: string): DemoUser | undefined {
  return loadState().users.find((u) => u.id === id);
}
