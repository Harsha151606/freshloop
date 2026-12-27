import { parseFoodCSV } from '@/lib/csv';
import { readJSON, InputError, object } from '@/lib/api-input';

// Always local and deterministic: a configured provider key cannot trigger a charge.
export async function POST(req: Request) {
  try {
    const body = await readJSON(req);
    if (!object(body) || typeof body.content !== 'string' || !body.content.trim()) throw new InputError('CSV content is required.');
    if (body.content.length > 20_000) throw new InputError('CSV must be at most 20,000 characters.', 413);
    return Response.json({...parseFoodCSV(body.content), isAIGenerated:false});
  } catch (error) {
    return Response.json({error:error instanceof InputError ? error.message : 'Unable to process the request.'},
      {status:error instanceof InputError ? error.status : 500});
  }
}
