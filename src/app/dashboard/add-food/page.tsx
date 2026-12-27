'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Upload,
  AlertCircle,
  CheckCircle2,
  Info,
} from 'lucide-react';
import Link from 'next/link';
import {
  Card,
  CardHeader,
  CardContent,
  Button,
  ButtonLink,
  Input,
  Textarea,
  Select,
  Dialog,
} from '@/components/ui';
import { useCurrentUser, useMounted, usePersistenceWarning } from '@/lib/hooks';
import { getOrganization } from '@/lib/store';
import { postFoodListing } from '@/lib/operations';
import { inventoryQuantity } from '@/lib/food-validation';
import { parseFoodCSV } from '@/lib/csv';
import type { FoodListing, FoodCategory, StorageRequirement } from '@/lib/types';

const categoryOptions = [
  { value: 'prepared_meals', label: 'Prepared Meals' },
  { value: 'bakery', label: 'Bakery' },
  { value: 'dairy', label: 'Dairy' },
  { value: 'produce', label: 'Fresh Produce' },
  { value: 'packaged', label: 'Packaged Food' },
  { value: 'beverages', label: 'Beverages' },
  { value: 'frozen', label: 'Frozen' },
  { value: 'other', label: 'Other' },
];

const storageOptions = [
  { value: 'ambient', label: 'Ambient (Room Temperature)' },
  { value: 'refrigerated', label: 'Refrigerated (2-8°C)' },
  { value: 'frozen', label: 'Frozen (-18°C or below)' },
  { value: 'hot_holding', label: 'Hot Holding (60°C+)' },
];

const unitOptions = [
  { value: 'kg', label: 'Kilograms (kg)' },
  { value: 'litres', label: 'Litres' },
  { value: 'portions', label: 'Portions' },
  { value: 'pieces', label: 'Pieces' },
  { value: 'packs', label: 'Packs' },
];

interface FormState {
  foodName: string;
  category: FoodCategory;
  quantity: string;
  weightPerUnitKg: string;
  unit: string;
  preparedAt: string;
  expiresAt: string;
  safePickupDeadline: string;
  pickupArea: string;
  storageRequirement: StorageRequirement;
  allergens: string;
  description: string;
}

interface FormErrors {
  [key: string]: string;
}

export default function AddFoodPage() {
  const { user } = useCurrentUser();
  const mounted = useMounted();
  const router = useRouter();
  const [showCSVDialog, setShowCSVDialog] = useState(false);
  const [csvContent, setCsvContent] = useState('');
  const [csvResult, setCsvResult] = useState<ReturnType<typeof parseFoodCSV> | null>(null);
  const [showSuccess, setShowSuccess] = useState(false);
  const temporary = !!usePersistenceWarning() && !!user?.isDemo;
  useEffect(() => {
    if (!showSuccess) return;
    const timer = setTimeout(() => router.push('/dashboard'), 1500);
    return () => clearTimeout(timer);
  }, [showSuccess, router]);
  const [submitting, setSubmitting] = useState(false);

  const org = user ? getOrganization(user.organizationId) : undefined;

  const [form, setForm] = useState<FormState>({
    foodName: '',
    category: 'prepared_meals',
    quantity: '',
    weightPerUnitKg: '',
    unit: 'kg',
    preparedAt: '',
    expiresAt: '',
    safePickupDeadline: '',
    pickupArea: org?.area || '',
    storageRequirement: 'ambient',
    allergens: '',
    description: '',
  });

  const [errors, setErrors] = useState<FormErrors>({});

  if (!mounted || !user) return null;

  const validate = (): boolean => {
    const newErrors: FormErrors = {};

    if (!form.foodName.trim()) newErrors.foodName = 'Food name is required.';
    if (!inventoryQuantity(Number(form.quantity))) newErrors.quantity = 'Enter a positive quantity up to 1,000,000 with at most two decimal places.';
    if (!form.expiresAt) newErrors.expiresAt = 'Expiry date and time are required.';
    if (!form.safePickupDeadline) newErrors.safePickupDeadline = 'Safe pickup deadline is required.';
    if (!form.pickupArea.trim()) newErrors.pickupArea = 'Pickup area is required.';

    // Validate pickup deadline is before expiry
    if (form.expiresAt && form.safePickupDeadline) {
      if (new Date(form.safePickupDeadline) > new Date(form.expiresAt)) {
        newErrors.safePickupDeadline = 'Pickup deadline must be before expiry.';
      }
    }

    // Validate expiry is in the future
    if (form.expiresAt && new Date(form.expiresAt) <= new Date()) {
      newErrors.expiresAt = 'Expiry must be in the future.';
    }

    if (form.unit !== 'kg' && (!Number.isFinite(Number(form.weightPerUnitKg)) || Number(form.weightPerUnitKg) <= 0)) newErrors.weightPerUnitKg = 'Enter measured kilograms per unit.';
    if (form.safePickupDeadline && (!Number.isFinite(Date.parse(form.safePickupDeadline)) || Date.parse(form.safePickupDeadline) <= Date.now())) newErrors.safePickupDeadline = 'Pickup deadline must be a valid future time.';
    if (form.preparedAt && (!Number.isFinite(Date.parse(form.preparedAt)) || Date.parse(form.preparedAt) > Date.now())) newErrors.preparedAt = 'Preparation time cannot be in the future.';
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || showSuccess || !validate()) return;
    setSubmitting(true);
    try {
    await postFoodListing({
      donorId: user.id,
      organizationId: user.organizationId,
      foodName: form.foodName.trim(),
      category: form.category,
      quantity: Number(form.quantity),
      unit: form.unit,
      weightPerUnitKg: form.unit === 'kg' ? 1 : Number(form.weightPerUnitKg),
      preparedAt: form.preparedAt ? new Date(form.preparedAt).toISOString() : null,
      receivedAt: null,
      expiresAt: new Date(form.expiresAt).toISOString(),
      safePickupDeadline: new Date(form.safePickupDeadline).toISOString(),
      pickupArea: form.pickupArea.trim(),
      storageRequirement: form.storageRequirement,
      allergens: form.allergens
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean),
      description: form.description.trim(),
    });

    } catch (error) {
      setErrors({submit:error instanceof Error ? error.message : 'Unable to save listing.'});
      return;
    } finally { setSubmitting(false); }
    setShowSuccess(true);

  };

  const reviewCandidate = (candidate: Partial<FoodListing>) => {
    setForm(prev => ({...prev,foodName:candidate.foodName || '',quantity:String(candidate.quantity || ''),unit:candidate.unit || 'kg',
      weightPerUnitKg:candidate.weightPerUnitKg ? String(candidate.weightPerUnitKg) : '',category:candidate.category || 'other',
      storageRequirement:candidate.storageRequirement || 'ambient',allergens:candidate.allergens?.join(', ') || '',
      pickupArea:candidate.pickupArea || prev.pickupArea,description:candidate.description || '',expiresAt:'',safePickupDeadline:'',preparedAt:''}));
    setErrors({});setShowCSVDialog(false);
  };

  const updateField = (field: keyof FormState, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (errors[field]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  };

  return (
    <div className="max-w-2xl mx-auto animate-fade-in">
      {/* Success overlay */}
      {showSuccess && (
        <div className="fixed inset-0 z-50 bg-white/80 flex items-center justify-center">
          <div className="text-center animate-fade-in">
            {temporary ? <AlertCircle className="w-16 h-16 text-amber-600 mx-auto mb-4" /> :
              <CheckCircle2 className="w-16 h-16 text-forest-500 mx-auto mb-4" />}
            <h2 role={temporary ? 'alert' : 'status'} className="text-xl font-bold text-text">
              {temporary ? 'Listing added only in this tab' : 'Listing Added Successfully!'}
            </h2>
            <p className="text-sm text-text-secondary mt-2">Redirecting to dashboard...</p>
          </div>
        </div>
      )}

      {/* Header */}
      <div className="mb-8">
        <Link
          href="/dashboard"
          className="inline-flex items-center gap-1.5 text-sm text-text-secondary hover:text-forest-600 transition-colors mb-4"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to dashboard
        </Link>
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-text">Add Surplus Food</h1>
            <p className="text-sm text-text-secondary mt-1">
              List food that is still safe and available for rescue.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => setShowCSVDialog(true)}>
            <Upload className="w-4 h-4" />
            Import CSV
          </Button>
        </div>
      </div>

      {/* Form */}
      <form onSubmit={handleSubmit} className="space-y-6">
        {errors.submit && <p role="alert" className="text-red-700">{errors.submit}</p>}
        <Card>
          <CardHeader>
            <h2 className="text-base font-semibold text-text">Food Details</h2>
          </CardHeader>
          <CardContent className="space-y-4">
            <Input
              label="Food Name"
              placeholder="e.g., Vegetable Biryani, Mixed Salad"
              value={form.foodName}
              onChange={(e) => updateField('foodName', e.target.value)}
              error={errors.foodName}
              required
            />
            <div className="grid grid-cols-2 gap-4">
              <Select
                label="Category"
                options={categoryOptions}
                value={form.category}
                onChange={(e) => updateField('category', e.target.value)}
              />
              <Select
                label="Storage Requirement"
                options={storageOptions}
                value={form.storageRequirement}
                onChange={(e) => updateField('storageRequirement', e.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Input
                label="Quantity"
                type="number"
                min="0.01"
                step="0.01"
                placeholder="e.g., 25"
                value={form.quantity}
                onChange={(e) => updateField('quantity', e.target.value)}
                error={errors.quantity}
                required
              />
              <Select
                label="Unit"
                options={unitOptions}
                value={form.unit}
                onChange={(e) => updateField('unit', e.target.value)}
              />
            </div>
            {form.unit !== 'kg' && <Input label="Kilograms per unit" type="number" min="0.000001" step="0.000001" value={form.weightPerUnitKg} onChange={e => updateField('weightPerUnitKg',e.target.value)} error={errors.weightPerUnitKg} hint="Weigh one unit; impact totals use this measurement." required />}
            <Textarea
              label="Description"
              placeholder="Describe the food, packaging, and any other details..."
              value={form.description}
              onChange={(e) => updateField('description', e.target.value)}
            />
            <Input
              label="Allergens"
              placeholder="e.g., gluten, dairy, nuts (comma-separated)"
              value={form.allergens}
              onChange={(e) => updateField('allergens', e.target.value)}
              hint="Leave empty if none or unknown."
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <h2 className="text-base font-semibold text-text">Timing & Pickup</h2>
          </CardHeader>
          <CardContent className="space-y-4">
            <Input
              label="Prepared / Received At (optional)"
              type="datetime-local"
              error={errors.preparedAt}
              value={form.preparedAt}
              onChange={(e) => updateField('preparedAt', e.target.value)}
              hint="When the food was prepared or received."
            />
            <div className="grid grid-cols-2 gap-4">
              <Input
                label="Expiry / Use-By"
                type="datetime-local"
                value={form.expiresAt}
                onChange={(e) => updateField('expiresAt', e.target.value)}
                error={errors.expiresAt}
                required
              />
              <Input
                label="Safe Pickup Deadline"
                type="datetime-local"
                value={form.safePickupDeadline}
                onChange={(e) => updateField('safePickupDeadline', e.target.value)}
                error={errors.safePickupDeadline}
                required
              />
            </div>
            <Input
              label="Pickup Area"
              placeholder="e.g., Indiranagar, MG Road"
              value={form.pickupArea}
              onChange={(e) => updateField('pickupArea', e.target.value)}
              error={errors.pickupArea}
              required
            />
          </CardContent>
        </Card>

        {/* Info note */}
        <div className="flex gap-3 p-4 bg-forest-50 border border-forest-200 rounded-[var(--radius-md)]">
          <Info className="w-4.5 h-4.5 text-forest-600 shrink-0 mt-0.5" />
          <p className="text-sm text-forest-700">
            Only list food that is safe for consumption. Expired or unsafe food will not be matched
            with recipients. All listings are clearly labeled as demo data.
          </p>
        </div>

        <div className="flex justify-end gap-3">
          <ButtonLink href="/dashboard" variant="outline">Cancel</ButtonLink>
          <Button type="submit" disabled={showSuccess || submitting}>{submitting ? 'Saving...' : 'Post Listing'}</Button>
        </div>
      </form>

      {/* CSV Import Dialog */}
      <Dialog
        open={showCSVDialog}
        onClose={() => setShowCSVDialog(false)}
        title="Import Food Listings from CSV"
        footer={
          <>
            <Button variant="outline" onClick={() => setShowCSVDialog(false)}>Cancel</Button>
            <Button
              onClick={() => {
                setCsvResult(parseFoodCSV(csvContent));
              }}
            >
              Extract Listings
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-text-secondary">
            Paste CSV data containing food inventory. The free local parser extracts items for your review.
          </p>
          <div className="flex gap-2 p-3 bg-amber-50 border border-amber-200 rounded-[var(--radius-md)]">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <p className="text-xs text-amber-700">
              No API key or paid service is required.
              Extracted results are never saved automatically — you will always review before posting.
            </p>
          </div>
          {csvResult && <div aria-live="polite" className="space-y-2">
            {csvResult.warnings.map((warning,i)=><p key={i} className="text-xs text-amber-800">{warning}</p>)}
            {csvResult.candidates.map((item,i)=><div key={i} className="flex items-center justify-between gap-2 border p-2 rounded"><span>{item.foodName} - {item.quantity} {item.unit}</span><Button size="sm" onClick={()=>reviewCandidate(item)}>Review item</Button></div>)}
          </div>}
          <Textarea
            label="CSV Data"
            placeholder={`name,quantity,unit,category,storage\nVegetable Biryani,25,kg,prepared_meals,hot_holding\nFresh Bread,10,kg,bakery,ambient`}
            value={csvContent}
            onChange={(e) => setCsvContent(e.target.value)}
            className="min-h-[150px] font-mono text-xs"
          />
        </div>
      </Dialog>
    </div>
  );
}
