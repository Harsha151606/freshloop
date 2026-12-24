import { demoEnabled } from '@/utils/supabase/config';
import type { AIPriorityExplanation, FoodListing } from './types';

export interface PriorityItem {
  foodName: string;
  urgencyScore: number;
  reasons: string[];
  timeRemaining: number;
}

export function explainLocally(listings: PriorityItem[]): AIPriorityExplanation {
  const details = listings
    .slice(0, 5)
    .map((l, i) => `${i + 1}. ${l.foodName} (urgency ${l.urgencyScore}/100, ${l.timeRemaining} min left)`)
    .join('\n');
  return {
    summary: listings.length
      ? `${listings.length} listings ranked by urgency.`
      : 'No active listings to prioritize.',
    details: details || 'New listings will be ranked by pickup deadline, quantity and storage requirements.',
    isAIGenerated: false,
    generatedAt: new Date().toISOString(),
  };
}

async function request(path: string, body: unknown, signal?: AbortSignal) {
  if (demoEnabled || typeof window === 'undefined') return null;
  try {
    const timeout = AbortSignal.timeout(12000);
    const res = await fetch('/api/ai/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

export async function generatePriorityExplanation(
  listings: PriorityItem[],
  signal?: AbortSignal
): Promise<AIPriorityExplanation> {
  if (!listings.length) return explainLocally([]);
  const items = listings.slice(0, 10);
  return (await request('explain', { listings: items }, signal)) ?? explainLocally(items);
}

export const categories = [
  'prepared_meals',
  'bakery',
  'dairy',
  'produce',
  'packaged',
  'beverages',
  'frozen',
  'other',
] as const;
export const units = ['kg', 'litres', 'pieces', 'portions', 'packs'] as const;
export const storage = ['ambient', 'refrigerated', 'frozen', 'hot_holding'] as const;
export interface Extraction {
  candidates: Partial<FoodListing>[];
  confidence: number;
  warnings: string[];
}

export async function extractFoodListingsFromCSV(content: string): Promise<Extraction> {
  if (content.length > 4000)
    return { candidates: [], confidence: 0, warnings: ['Limit the import to 4,000 characters.'] };
  return (await request('extract', { content })) ?? parseCSVManually(content);
}

// Single-line CSV records including quoted commas and escaped double quotes.
function cells(line: string): string[] {
  const values: string[] = [];
  let cell = '',
    quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') {
      if (quoted && line[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && line[i] === ',') {
      values.push(cell.trim());
      cell = '';
    } else cell += line[i];
  }
  return quoted ? [] : [...values, cell.trim()];
}

export function parseCSVManually(content: string): Extraction {
  const [header, ...rows] = content.trim().split(/\r?\n/);
  const headers = cells(header).map((field) => field.toLowerCase().replace(/\s+/g, '_'));
  const groups = [
    ['name', 'food_name', 'food', 'item'],
    ['qty', 'quantity'],
    ['storage', 'storage_requirement'],
    ['unit'],
    ['allergens'],
  ];
  if (
    !headers.length ||
    new Set(headers).size !== headers.length ||
    groups.some((group) => headers.filter((h) => group.includes(h)).length > 1)
  ) {
    return { candidates: [], confidence: 0, warnings: ['Use one unambiguous header per column.'] };
  }
  const candidates: Extraction['candidates'] = [];
  const warnings: string[] = [];
  if (rows.length > 50) warnings.push('Only the first 50 rows were read.');
  for (const [index, line] of rows.slice(0, 50).entries()) {
    const data = cells(line);
    const get = (...keys: string[]) => data[headers.findIndex((h) => keys.includes(h))] || '';
    const foodName = get('name', 'food_name', 'food', 'item');
    const amount = get('quantity', 'qty');
    const quantity = Number(amount);
    const requirement = storage.find(
      (s) => s === get('storage', 'storage_requirement').toLowerCase().replace(/\s+/g, '_')
    );
    const unit = units.find((u) => u === get('unit').toLowerCase());
    if (
      data.length !== headers.length ||
      !/^(?:[0-9]+(?:\.[0-9]{1,2})?|\.[0-9]{1,2})$/.test(amount) ||
      !foodName ||
      foodName.length > 120 ||
      (!unit && get('unit')) ||
      !(quantity > 0 && quantity <= 1000000) ||
      Number(quantity.toFixed(2)) !== quantity
    ) {
      warnings.push('Skipped invalid row ' + (index + 2) + '.');
      continue;
    }
    if (!unit || !requirement) warnings.push('Confirm unit and storage for row ' + (index + 2) + '.');
    candidates.push({
      foodName,
      quantity,
      unit,
      category: categories.find((c) => c === get('category').toLowerCase().replace(/\s+/g, '_')) ?? 'other',
      storageRequirement: requirement,
      allergens: get('allergens')
        .split(';')
        .map((a) => a.trim())
        .filter(Boolean),
      pickupArea: get('area', 'location', 'pickup_area'),
      description: get('description', 'desc'),
    });
  }
  warnings.push(
    candidates.length
      ? 'CSV parsed with local rules. Check all fields before posting.'
      : 'Include a header with name and quantity, followed by at least one valid food row.'
  );
  return { candidates, confidence: candidates.length ? 0.5 : 0, warnings };
}
