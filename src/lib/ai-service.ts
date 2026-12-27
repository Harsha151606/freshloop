import { parseFoodCSV } from './csv';
import { demoEnabled } from '@/utils/supabase/config';
import type { AIPriorityExplanation, FoodListing } from './types';

export interface PriorityItem {
  foodName: string;
  urgencyScore: number;
  reasons: string[];
  timeRemaining: number;
}

export function explainLocally(listings: PriorityItem[]): AIPriorityExplanation {
  const details = [...listings].sort((a,b) => b.urgencyScore - a.urgencyScore)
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

export function parseCSVManually(content: string): Extraction {
  return parseFoodCSV(content, { review: true });
}
