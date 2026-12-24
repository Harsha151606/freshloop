'use client';

import { PagedList } from '@/components/paged-list';

import { useMemo } from 'react';
import { BarChart3, Leaf as LeafIcon, Utensils, Weight, CheckCircle2, Info } from 'lucide-react';
import { Card, CardHeader, CardContent, StatCard, Badge, EmptyState } from '@/components/ui';
import { useImpactRecords, useOrganizations, useMounted, useRescueRequests } from '@/lib/hooks';
import { useAuth } from '@/lib/auth-context';
import { categoryLabel, formatDate } from '@/lib/utils';

function Breakdown({ title, data }: { title: string; data: { name: string; value: number }[] }) {
  const max = data.reduce((highest, row) => Math.max(highest, row.value), 0);
  return (
    <Card>
      <CardHeader>
        <h2 className="text-base font-semibold text-text">{title}</h2>
      </CardHeader>
      <CardContent>
        {max === 0 ? (
          <p className="text-sm text-text-muted">No deliveries by weight yet.</p>
        ) : (
          <ul className="space-y-4 max-h-72 overflow-auto pr-2">
            {data.map(({ name, value }, index) => (
              <li key={index} className="space-y-1.5">
                <div className="flex items-baseline justify-between gap-4 text-sm">
                  <span className="truncate text-text-secondary" title={name}>
                    {name}
                  </span>
                  <strong className="whitespace-nowrap tabular-nums">{value.toLocaleString()} kg</strong>
                </div>
                <div aria-hidden="true" className="h-2 rounded-full bg-forest-50">
                  <div
                    className="h-full rounded-full bg-forest-600"
                    style={{ width: (100 * value) / max + '%' }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export default function ImpactPage() {
  const allImpacts = useImpactRecords();
  const rescues = useRescueRequests();
  const orgs = useOrganizations();
  const mounted = useMounted();
  const { user, isDemo } = useAuth();

  // Demo mode deliberately shows the seeded portfolio. Real accounts see only
  // completed rescues linked to their organization or volunteer assignments.
  const impacts = useMemo(() => {
    if (!user) return [];
    if (isDemo) return allImpacts;

    if (user.role === 'donor') {
      return user.organizationId
        ? allImpacts.filter((impact) => impact.donorOrgId === user.organizationId)
        : [];
    }

    if (user.role === 'recipient') {
      return user.organizationId
        ? allImpacts.filter((impact) => impact.recipientOrgId === user.organizationId)
        : [];
    }

    if (user.role === 'volunteer') {
      const completedRescueIds = new Set(
        rescues
          .filter((rescue) => rescue.volunteerId === user.id && rescue.status === 'delivered')
          .map((rescue) => rescue.id)
      );
      return allImpacts.filter((impact) => completedRescueIds.has(impact.rescueRequestId));
    }

    return user.role === 'admin' ? allImpacts : [];
  }, [allImpacts, rescues, user, isDemo]);

  const summary = useMemo(() => {
    const names = new Map(orgs.map((org) => [org.id, org.name]));
    const category = new Map<string, number>();
    const donor = new Map<string, number>();
    let totalKg = 0,
      totalMeals = 0,
      totalCO2 = 0;
    for (const row of impacts) {
      if (row.unit && row.unit !== 'kg') continue;
      totalKg += row.quantityKg;
      totalMeals += row.estimatedMeals;
      totalCO2 += row.estimatedCO2SavedKg;
      category.set(row.category, (category.get(row.category) ?? 0) + row.quantityKg);
      donor.set(row.donorOrgId, (donor.get(row.donorOrgId) ?? 0) + row.quantityKg);
    }
    const rows = (counts: Map<string, number>, label: (id: string) => string) =>
      Array.from(counts, ([key, value]) => ({ name: label(key), value: Number(value.toFixed(2)) })).sort(
        (a, b) => b.value - a.value
      );
    return {
      totalKg: Number(totalKg.toFixed(2)),
      totalMeals,
      totalCO2: Number(totalCO2.toFixed(1)),
      byCategory: rows(category, categoryLabel),
      byDonor: rows(donor, (id) => names.get(id) || 'Donor'),
    };
  }, [impacts, orgs]);

  if (!mounted) return null;

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h1 className="text-2xl font-bold text-text">Impact Dashboard</h1>
        <p className="text-sm text-text-secondary mt-1">
          Outcomes from completed rescues. Only delivered food is counted.
        </p>
      </div>

      {/* Disclaimer */}
      <div className="flex gap-3 p-3 bg-lime-50 border border-lime-200 rounded-[var(--radius-md)]">
        <Info className="w-4 h-4 text-forest-600 shrink-0 mt-0.5" />
        <p className="text-xs text-forest-700">
          {isDemo
            ? 'Demo Mode: These figures are derived from simulated transactions and do not represent verified real-world impact. Meal and CO₂ estimates use standard conversion factors.'
            : 'This report includes completed rescues visible to your account. Weight, meal and emissions estimates use only deliveries measured in kilograms.'}
        </p>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Total Rescues" value={impacts.length} icon={<CheckCircle2 className="w-5 h-5" />} />
        <StatCard
          label="Food Rescued"
          value={`${summary.totalKg} kg`}
          icon={<Weight className="w-5 h-5" />}
        />
        <StatCard
          label="Estimated Meals"
          value={summary.totalMeals}
          icon={<Utensils className="w-5 h-5" />}
        />
        <StatCard
          label="CO₂ Saved (est.)"
          value={`${summary.totalCO2} kg`}
          icon={<LeafIcon className="w-5 h-5" />}
        />
      </div>

      {impacts.length === 0 ? (
        <Card>
          <CardContent>
            <EmptyState
              icon={<BarChart3 className="w-12 h-12" />}
              title="No impact data yet"
              description="Complete a rescue — from acceptance through delivery — to see impact metrics here."
            />
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Charts */}
          <div className="grid md:grid-cols-2 gap-4">
            <Breakdown title="Food Rescued by Category" data={summary.byCategory} />
            <Breakdown title="Contributions by Donor" data={summary.byDonor} />
          </div>

          {/* Recent rescues */}
          <Card>
            <CardHeader>
              <h2 className="text-base font-semibold text-text">Completed Rescues</h2>
            </CardHeader>
            <CardContent>
              <PagedList items={impacts} size={25} label="Completed rescue pages">
                {(rows) => (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-border-subtle">
                          <th className="text-left py-2 px-3 text-xs font-medium text-text-muted">Food</th>
                          <th className="text-left py-2 px-3 text-xs font-medium text-text-muted">
                            Category
                          </th>
                          <th className="text-right py-2 px-3 text-xs font-medium text-text-muted">
                            Quantity
                          </th>
                          <th className="text-right py-2 px-3 text-xs font-medium text-text-muted">Meals</th>
                          <th className="text-right py-2 px-3 text-xs font-medium text-text-muted">
                            CO₂ Saved
                          </th>
                          <th className="text-left py-2 px-3 text-xs font-medium text-text-muted">
                            Completed
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((impact) => (
                          <tr key={impact.id} className="border-b border-border-subtle last:border-0">
                            <td className="py-2.5 px-3 font-medium text-text">{impact.foodName}</td>
                            <td className="py-2.5 px-3 text-text-secondary">
                              <Badge variant="outline" className="text-[10px]">
                                {categoryLabel(impact.category)}
                              </Badge>
                            </td>
                            <td className="py-2.5 px-3 text-right text-text">
                              {impact.quantity ?? impact.quantityKg} {impact.unit ?? 'kg'}
                            </td>
                            <td className="py-2.5 px-3 text-right text-text">
                              {impact.unit && impact.unit !== 'kg' ? '—' : impact.estimatedMeals}
                            </td>
                            <td className="py-2.5 px-3 text-right text-forest-600">
                              {impact.unit && impact.unit !== 'kg' ? '—' : impact.estimatedCO2SavedKg + ' kg'}
                            </td>
                            <td className="py-2.5 px-3 text-text-muted text-xs">
                              {formatDate(impact.completedAt)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </PagedList>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
