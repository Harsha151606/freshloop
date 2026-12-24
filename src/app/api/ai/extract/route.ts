import { z } from 'zod';
import { categories, parseCSVManually, storage, units } from '@/lib/ai-service';
import { authorizeAI, generate, json, readInput } from '@/lib/ai-server';

const request = z.strictObject({ content: z.string().trim().min(1).max(4000) });
const extraction = z.strictObject({
  items: z
    .array(
      z.strictObject({
        foodName: z.string().trim().min(1).max(120),
        category: z.enum(categories),
        quantity: z
          .number()
          .positive()
          .max(1000000)
          .refine((n) => n === Number(n.toFixed(2))),
        unit: z.enum(units).optional(),
        storageRequirement: z.enum(storage).optional(),
        allergens: z.array(z.string().trim().min(1).max(64)).max(20).optional(),
        pickupArea: z.string().trim().max(120).optional(),
      })
    )
    .min(1)
    .max(50),
});

export async function POST(req: Request) {
  const input = await readInput(req, request);
  if (input instanceof Response) return input;
  const denied = await authorizeAI(true);
  if (denied) return denied;
  const result = await generate(
    `Extract inventory as JSON {items: [{foodName,category,quantity,unit,storageRequirement,allergens,pickupArea}]}.
     Allowed categories ${categories.join(', ')}. Units ${units.join(', ')}. Storage ${storage.join(', ')}.
     Skip missing quantities. Omit unknown fields. Do not estimate units, dates, allergens or storage.`,
    input.content,
    extraction,
    req.signal
  );
  return json(
    result
      ? {
          candidates: result.items,
          warnings: ['AI drafts require review before posting.'],
          isAIGenerated: true,
        }
      : { ...parseCSVManually(input.content), isAIGenerated: false }
  );
}
