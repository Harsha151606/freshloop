import { z } from 'zod';
import { explainLocally } from '@/lib/ai-service';
import { authorizeAI, generate, json, readInput } from '@/lib/ai-server';

const briefing = z.strictObject({
  summary: z.string().trim().min(1).max(500),
  details: z.string().trim().min(1).max(3000),
});
const request = z.strictObject({
  listings: z
    .array(
      z.strictObject({
        foodName: z.string().trim().min(1).max(120),
        urgencyScore: z.number().min(0).max(100),
        timeRemaining: z.int().nonnegative(),
        reasons: z.array(z.string().max(240)).max(8),
      })
    )
    .max(10),
});

export async function POST(req: Request) {
  const input = await readInput(req, request);
  if (input instanceof Response) return input;
  const denied = await authorizeAI();
  if (denied) return denied;
  const result =
    input.listings.length &&
    (await generate(
      'Summarize priorities for food pickup. Return JSON with summary and details strings. Follow the supplied ranking. Do not invent times or safety recommendations.',
      input.listings,
      briefing,
      req.signal
    ));
  return json(
    result
      ? { ...result, isAIGenerated: true, generatedAt: new Date().toISOString() }
      : explainLocally(input.listings)
  );
}
