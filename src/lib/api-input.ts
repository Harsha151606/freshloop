export class InputError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
export async function readJSON(req: Request, maxBytes = 32_768): Promise<unknown> {
  if (Number(req.headers.get('content-length')) > maxBytes) throw new InputError('Request too large.', 413);
  const reader = req.body?.getReader();
  if (!reader) throw new InputError('A JSON body is required.');
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        // A transport cleanup failure does not change the observed request size.
        void reader.cancel().catch(() => {});
        throw new InputError('Request too large.', 413);
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) {bytes.set(chunk,offset); offset+=chunk.length;}
  try { return JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(bytes)); }
  catch { throw new InputError('Malformed JSON.'); }
}
export function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
