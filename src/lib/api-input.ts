import type { z } from 'zod';

const MAX_BYTES = 16 * 1024;
export const headers = { 'Cache-Control': 'private, no-store' };
export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers });
}

export async function readInput<T>(
  req: Request,
  schema: z.ZodType<T>,
  app = process.env.NEXT_PUBLIC_APP_URL || req.url
): Promise<T | Response> {
  const origin = req.headers.get('origin');
  if (req.headers.get('sec-fetch-site') === 'cross-site' || (origin && origin !== new URL(app).origin)) {
    return json({ error: 'Origin rejected' }, 403);
  }
  if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return json({ error: 'Expected JSON' }, 415);
  }
  const tooLarge = () => json({ error: 'Request too large' }, 413);
  if (Number(req.headers.get('content-length')) > MAX_BYTES) return tooLarge();
  const reader = req.body?.getReader();
  if (!reader) return json({ error: 'Missing body' }, 400);
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let size = 0,
      text = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) {
        void reader.cancel().catch(() => {});
        return tooLarge();
      }
      text += decoder.decode(value, { stream: true });
    }
    const parsed = schema.safeParse(JSON.parse(text + decoder.decode()));
    if (parsed.success) return parsed.data;
  } catch {
    // Avoid logging account data, uploaded rows or validation values.
  } finally {
    reader.releaseLock();
  }
  return json({ error: 'Invalid request' }, 400);
}
