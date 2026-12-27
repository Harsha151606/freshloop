'use client';

import { ButtonLink } from '@/components/ui';

import { useNow, usePersistenceWarning } from '@/lib/hooks';

import { PagedList } from '@/components/paged-list';

import { useMemo, useState } from 'react';
import {
  Package,
  Clock,
  MapPin,
  Thermometer,
  AlertTriangle,
  CheckCircle2,
  ArrowRight,
  Filter,
} from 'lucide-react';
import { Card, CardContent, Badge, Button, Dialog, EmptyState, Select } from '@/components/ui';
import { useCurrentUser, useFoodListings, useRescueRequests, useMounted } from '@/lib/hooks';
import { getOrganization } from '@/lib/store';
import { claimListing, useOperation } from '@/lib/operations';
import { categories } from '@/lib/ai-service';
import { quantityInKg } from '@/lib/food-validation';
import { calculateUrgency } from '@/lib/urgency-engine';
import { scoreRecipient } from '@/lib/matching-engine';
import { formatTimeRemaining, categoryLabel, storageLabel, minutesFromNow } from '@/lib/utils';
import type { FoodListing } from '@/lib/types';

export default function OpportunitiesPage() {
  const { user } = useCurrentUser();
  const allListings = useFoodListings();
  const rescues = useRescueRequests();
  const mounted = useMounted();
  const now = useNow();
  const warning = usePersistenceWarning();
  const operation = useOperation();
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [acceptDialog, setAcceptDialog] = useState<{
    listing: FoodListing;
    quantity: string;
  } | null>(null);
  const [acceptError, setAcceptError] = useState('');
  const [acceptSuccess, setAcceptSuccess] = useState('');

  const recipientOrg = user ? getOrganization(user.organizationId) : undefined;

  const opportunities = useMemo(() => {
    return allListings
      .filter((l) => l.status === 'posted' || l.status === 'partially_claimed')
      .filter((l) => categoryFilter === 'all' || l.category === categoryFilter)
      .map((listing) => {
        const urgency = calculateUrgency(listing, now);
        const myMatch = recipientOrg ? scoreRecipient(listing, recipientOrg) : undefined;
        return { listing, urgency, match: myMatch };
      })
      .filter((item) => item.urgency.isEligible)
      .sort((a, b) => b.urgency.score - a.urgency.score);
  }, [allListings, recipientOrg, categoryFilter, now]);

  const myClaims = useMemo(
    () =>
      new Map(
        rescues
          .filter((r) => r.recipientId === user?.id && !['cancelled', 'delivered'].includes(r.status))
          .map((r) => [r.listingId, r])
      ),
    [rescues, user]
  );

  if (!mounted || !user) return null;

  const handleAccept = async () => {
    if (!acceptDialog || !user) return;
    setAcceptError('');
    operation.clearError();

    const qty = parseFloat(acceptDialog.quantity);
    if (!Number.isFinite(qty) || qty <= 0 || Number(qty.toFixed(2)) !== qty) {
      setAcceptError('Enter a valid quantity.');
      return;
    }
    if (qty > acceptDialog.listing.availableQuantity) {
      setAcceptError(
        `Only ${acceptDialog.listing.availableQuantity} ${acceptDialog.listing.unit} available.`
      );
      return;
    }

    if (
      recipientOrg &&
      (quantityInKg(acceptDialog.listing, qty) ?? Infinity) > recipientOrg.maxCapacityKg
    ) {
      setAcceptError('Your verified capacity is ' + recipientOrg.maxCapacityKg + ' kg.');
      return;
    }

    const match = recipientOrg
      ? scoreRecipient({ ...acceptDialog.listing, availableQuantity: qty }, recipientOrg)
      : null;

    if (match && !match.isEligible) {
      setAcceptError(match.ineligibilityReason || 'This listing cannot be claimed.');
      return;
    }
    const saved = await operation.run(() =>
      claimListing({
        listingId: acceptDialog.listing.id,
        recipientId: user.id,
        recipientOrgId: user.organizationId,
        quantity: qty,
        matchScore: match?.score ?? 0,
        matchExplanation: match?.explanation ?? 'Direct rescue request.',
      })
    );
    if (!saved) return;

    setAcceptSuccess(
      `Successfully accepted ${qty} ${acceptDialog.listing.unit} of ${acceptDialog.listing.foodName}!`
    );
    setTimeout(() => {
      setAcceptDialog(null);
      setAcceptSuccess('');
    }, 2000);
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-text">Rescue Opportunities</h1>
          <p className="text-sm text-text-secondary mt-1">
            Surplus food available for rescue. Accept what your organization can handle.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Filter className="w-4 h-4 text-text-muted" />
          <Select
            options={[
              { value: 'all', label: 'All Categories' },
              ...categories.map((c) => ({
                value: c,
                label: categoryLabel(c),
              })),
            ]}
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="w-44"
          />
        </div>
      </div>

      {!user.isDemo && !recipientOrg?.isVerified && (
        <p role="status" className="text-sm text-amber-800">
          A verified recipient organization is required to accept food.
        </p>
      )}
      {opportunities.length === 0 ? (
        <Card>
          <CardContent>
            <EmptyState
              icon={<Package className="w-10 h-10" />}
              title="No opportunities available"
              description={
                categoryFilter !== 'all'
                  ? 'No listings match your filter. Try a different category.'
                  : 'Check back soon — new surplus food listings appear throughout the day.'
              }
            />
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          <PagedList key={categoryFilter} items={opportunities} size={12} label="Opportunity pages">
            {(rows) =>
              rows.map(({ listing, urgency, match }) => {
                const donorOrg = getOrganization(listing.organizationId);
                const existingRescue = myClaims.get(listing.id);

                return (
                  <Card key={listing.id} hover>
                    <CardContent className="p-5">
                      <div className="flex flex-col sm:flex-row sm:items-start gap-4">
                        {/* Info */}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-base font-semibold text-text">{listing.foodName}</h3>
                            <Badge
                              variant={
                                urgency.level === 'critical'
                                  ? 'urgent'
                                  : urgency.level === 'high'
                                    ? 'warning'
                                    : 'secondary'
                              }
                            >
                              {urgency.level === 'critical' && <AlertTriangle className="w-3 h-3" />}
                              {urgency.level}
                            </Badge>
                          </div>

                          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-secondary">
                            <span className="flex items-center gap-1">
                              <Package className="w-3.5 h-3.5" />
                              {listing.availableQuantity} {listing.unit} available
                            </span>
                            <span className="flex items-center gap-1">
                              <Clock className="w-3.5 h-3.5" />
                              {formatTimeRemaining(urgency.timeRemainingMinutes)}
                            </span>
                            <span className="flex items-center gap-1">
                              <MapPin className="w-3.5 h-3.5" />
                              {listing.pickupArea}
                            </span>
                            <span className="flex items-center gap-1">
                              <Thermometer className="w-3.5 h-3.5" />
                              {storageLabel(listing.storageRequirement)}
                            </span>
                          </div>

                          {listing.description && (
                            <p className="mt-2 text-sm text-text-secondary line-clamp-2">
                              {listing.description}
                            </p>
                          )}

                          {donorOrg && (
                            <p className="mt-2 text-xs text-text-muted">
                              From: {donorOrg.name} ({donorOrg.area})
                            </p>
                          )}

                          {listing.allergens.length > 0 && (
                            <div className="mt-2 flex gap-1 flex-wrap">
                              {listing.allergens.map((a) => (
                                <Badge key={a} variant="outline" className="text-[10px]">
                                  {a}
                                </Badge>
                              ))}
                            </div>
                          )}

                          {/* Match explanation */}
                          {match && (
                            <div className="mt-3 p-2.5 bg-forest-50 border border-forest-200 rounded-[var(--radius-sm)] text-xs text-forest-700">
                              <span className="font-medium">Match ({match.score}%):</span> {match.explanation}
                            </div>
                          )}
                        </div>

                        {/* Actions */}
                        <div className="shrink-0 flex flex-col items-end gap-2">
                          {existingRescue ? (
                            <ButtonLink href={`/dashboard/rescue/${existingRescue.id}`} variant="secondary" size="sm">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                View Rescue
                              </ButtonLink>
                          ) : (
                            <Button
                              size="sm"
                              disabled={
                                !user.isDemo &&
                                (!recipientOrg?.isVerified ||
                                  (listing.storageRequirement !== 'ambient' &&
                                    !recipientOrg.storageCapabilities.includes(listing.storageRequirement)))
                              }
                              onClick={() =>
                                setAcceptDialog({
                                  listing,
                                  quantity: String(listing.availableQuantity),
                                })
                              }
                            >
                              Accept Rescue
                              <ArrowRight className="w-3.5 h-3.5" />
                            </Button>
                          )}
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })
            }
          </PagedList>
        </div>
      )}

      {/* Accept Dialog */}
      <Dialog
        open={!!acceptDialog}
        onClose={() => {
          setAcceptDialog(null);
          setAcceptError('');
          operation.clearError();
          setAcceptSuccess('');
        }}
        title="Accept Rescue"
        footer={
          acceptSuccess ? null : (
            <>
              <Button variant="outline" onClick={() => setAcceptDialog(null)}>
                Cancel
              </Button>
              <Button onClick={handleAccept} disabled={operation.pending || Boolean(acceptSuccess)}>
                Confirm Acceptance
              </Button>
            </>
          )
        }
      >
        {warning && <p role="alert" className="text-sm text-amber-900">{warning}</p>}
        {acceptSuccess ? (
          <div className="text-center py-4">
            <CheckCircle2 className="w-12 h-12 text-forest-500 mx-auto mb-3" />
            <p className="text-sm font-medium text-text">{acceptSuccess}</p>
          </div>
        ) : acceptDialog ? (
          <div className="space-y-4">
            <div className="p-3 bg-ivory-100 rounded-[var(--radius-md)]">
              <p className="text-sm font-medium text-text">{acceptDialog.listing.foodName}</p>
              <p className="text-xs text-text-secondary mt-1">
                {acceptDialog.listing.availableQuantity} {acceptDialog.listing.unit} available •{' '}
                {categoryLabel(acceptDialog.listing.category)} •{' '}
                {formatTimeRemaining(minutesFromNow(acceptDialog.listing.safePickupDeadline))}
              </p>
            </div>
            <div>
              <label className="block text-sm font-medium text-text mb-1.5">
                Quantity to accept ({acceptDialog.listing.unit})
              </label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                max={acceptDialog.listing.availableQuantity}
                value={acceptDialog.quantity}
                onChange={(e) =>
                  setAcceptDialog((prev) => (prev ? { ...prev, quantity: e.target.value } : null))
                }
                className="flex h-10 w-full rounded-[var(--radius-md)] border border-border bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-forest-400 focus:border-forest-400"
              />
              <p className="text-xs text-text-muted mt-1">
                Max: {acceptDialog.listing.availableQuantity} {acceptDialog.listing.unit}
              </p>
            </div>
            {(operation.error || acceptError) && (
              <div className="flex gap-2 p-3 bg-red-50 border border-red-200 rounded-[var(--radius-md)]">
                <AlertTriangle className="w-4 h-4 text-red-500 shrink-0" />
                <p className="text-xs text-red-700">{acceptError || operation.error}</p>
              </div>
            )}
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}
