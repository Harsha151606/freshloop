import { createClient } from '../utils/supabase/client';
import { createWorkflowGateway, type NewListing, type ClaimInput } from './workflow-gateway';
import * as store from './store';
import type { RescueRequest } from './types';

let revision = 0;
let pendingMutation = false;
function gateway() {
  const client = createClient();
  if (!client) throw new Error('Database connection is not configured.');
  return createWorkflowGateway(client);
}
export async function refreshAccountData(): Promise<void> {
  const scope = store.getAccountScope();
  if (!scope) return;
  const request = ++revision;
  try {
    const snapshot = await gateway().snapshot();
    if (request === revision) store.replaceAccountData(scope, snapshot);
  } catch (error) {
    if (request === revision) store.setDataWarning(scope, `Unable to refresh shared data. Displayed records may be stale. ${error instanceof Error ? error.message : 'Connection failed.'}`);
  }
}
async function mutate(action: (api: ReturnType<typeof gateway>) => Promise<void>): Promise<void> {
  const scope = store.getAccountScope();
  const actor = store.getCurrentUser();
  if (!scope || actor?.id !== scope || actor.isDemo !== false) throw new Error('Sign in before changing shared data.');
  if (pendingMutation) throw new Error('Wait for the current request to finish.');
  pendingMutation = true;
  ++revision; // Discard pre-mutation reads that complete after this request.
  try { await action(gateway()); }
  catch (error) {
    throw new Error(`${error instanceof Error ? error.message : 'Request failed.'} Refresh before retrying if the connection was interrupted.`);
  }
  finally { pendingMutation = false; }
  if (store.getAccountScope() === scope) await refreshAccountData();
}
export async function postFoodListing(listing: NewListing): Promise<void> {
  if (!store.getAccountScope()) { store.addFoodListing(listing); return; }
  await mutate(api => api.postListing(listing));
}
export async function acceptFood(input: ClaimInput): Promise<void> {
  if (!store.getAccountScope()) {
    const result = store.createRescueRequest(input);
    if ('error' in result) throw new Error(result.error);
    return;
  }
  await mutate(api => api.claim(input));
}
export async function changeRescueStatus(id: string, status: RescueRequest['status'], extra?: {volunteerId?: string; cancellationReason?: string}): Promise<void> {
  if (!store.getAccountScope()) {
    if (!store.updateRescueStatus(id, status, extra)) throw new Error('This action is no longer permitted. Refresh and check the rescue status.');
    return;
  }
  await mutate(api => api.transition(id, status, extra));
}
