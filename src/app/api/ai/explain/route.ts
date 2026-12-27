import { readJSON, InputError, object } from '@/lib/api-input';

export async function POST(req: Request) {
  try {
    const body = await readJSON(req);
    if (!object(body) || !Array.isArray(body.listings) || body.listings.length > 100) throw new InputError('Provide at most 100 listings.');
    const listings = body.listings.map(value => {
      if (!object(value) || typeof value.foodName !== 'string' || !value.foodName.trim() || value.foodName.length > 200 ||
          typeof value.urgencyScore !== 'number' || !Number.isFinite(value.urgencyScore) || value.urgencyScore < 0 || value.urgencyScore > 100 ||
          typeof value.timeRemaining !== 'number' || !Number.isFinite(value.timeRemaining) ||
          !Array.isArray(value.reasons) || value.reasons.length > 20 || value.reasons.some(r => typeof r !== 'string' || r.length > 500)) throw new InputError('Invalid listing details.');
      return {foodName:value.foodName, urgencyScore:value.urgencyScore, timeRemaining:value.timeRemaining};
    }).sort((a,b)=>b.urgencyScore-a.urgencyScore);
    const details = listings.slice(0,5).map((l,i)=>`${i+1}. ${l.foodName} (urgency: ${l.urgencyScore}/100, ${l.timeRemaining}min left)`).join('\n');
    return Response.json({summary:listings.length ? `${listings.length} listings ranked using local urgency rules.` : 'No active listings to prioritize.',
      details:details || 'Post a listing to see priorities.',isAIGenerated:false,generatedAt:new Date().toISOString()});
  } catch (error) {
    return Response.json({error:error instanceof InputError ? error.message : 'Unable to process the request.'},
      {status:error instanceof InputError ? error.status : 500});
  }
}
