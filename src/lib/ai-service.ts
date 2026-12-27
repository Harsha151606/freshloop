// ──────────────────────────────────────────────
// FreshLoop AI — AI Service Interface
// ──────────────────────────────────────────────
// Free deterministic extraction and explanation service.
// Falls back to deterministic logic when no API
// key is configured.

import type { FoodListing, AIPriorityExplanation } from './types';
import { parseFoodCSV } from './csv';

export function isAIAvailable(): boolean {
  // This build uses free deterministic processing only.
  return false;
}

export async function generatePriorityExplanation(
  listings: { foodName: string; urgencyScore: number; reasons: string[]; timeRemaining: number }[]
): Promise<AIPriorityExplanation> {
  // The browser uses the bounded local API route for explanations.
  if (typeof window !== 'undefined') {
    try {
      const res = await fetch('/api/ai/explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ listings }),
      });
      if (res.ok) {
        const data = await res.json();
        return {
          summary: data.summary,
          details: data.details,
          generatedAt: data.generatedAt || new Date().toISOString(),
          isAIGenerated: Boolean(data.isAIGenerated),
        };
      }
    } catch {
      // Fall through to deterministic fallback
    }
  }

  // Deterministic fallback
  const topItems = listings
    .slice(0, 5)
    .map((l, i) => `${i + 1}. ${l.foodName} (urgency: ${l.urgencyScore}/100, ${l.timeRemaining}min left)`)
    .join('\n');

  return {
    summary: `${listings.length} listings ranked by urgency. Top priority items need immediate rescue based on time sensitivity, quantity, and perishability.`,
    details: `Priority ranking (deterministic — AI standby):\n\n${topItems}\n\nRanking factors: safe pickup deadline, quantity available, storage perishability, and preparation age. Items with hot-holding requirements or under 1 hour remaining receive highest priority.`,
    generatedAt: new Date().toISOString(),
    isAIGenerated: false,
  };
}

export async function extractFoodListingsFromCSV(
  csvContent: string
): Promise<{
  candidates: Partial<FoodListing>[];
  confidence: number;
  warnings: string[];
}> {
  return parseFoodCSV(csvContent);
}
