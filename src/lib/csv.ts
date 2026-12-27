import type { FoodListing, FoodCategory, StorageRequirement } from './types';
import { FOOD_CATEGORIES, STORAGE_REQUIREMENTS, FOOD_UNITS, inventoryQuantity, quantityInKg } from './food-validation';

/** RFC-style quoted fields, including escaped quotes and embedded newlines. */
function rows(text: string): string[][] {
  const result: string[][] = []; let row: string[] = []; let field = ''; let quoted = false; let closed = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') { field += '"'; i++; }
      else if (quoted) { quoted = false; closed = true; }
      else if (closed || field.trim()) throw new Error('Unexpected quote in CSV field.');
      else quoted = true;
    } else if (!quoted && (c === ',' || c === '\n' || c === '\r')) {
      row.push(field.trim()); field = ''; closed = false;
      if (c !== ',') {
        if (row.some(Boolean)) result.push(row); row = [];
        if (c === '\r' && text[i + 1] === '\n') i++;
      }
    } else if (closed && c.trim()) throw new Error('Unexpected text after closing CSV quote.');
    else field += c;
  }
  if (quoted) throw new Error('CSV contains an unclosed quoted field.');
  row.push(field.trim()); if (row.some(Boolean)) result.push(row);
  return result;
}
export function parseFoodCSV(text: string, { review = false } = {}): {candidates: Partial<FoodListing>[]; confidence: number; warnings: string[]} {
  const warnings: string[] = [];
  if (text.length > 20_000) return {candidates: [], confidence: 0, warnings: ['CSV must be at most 20,000 characters.']};
  let data: string[][];
  try { data = rows(text.replace(/^\uFEFF/, '')); } catch (e) {
    return {candidates: [], confidence: 0, warnings: [(e as Error).message]};
  }
  if (!data.length) return {candidates: [], confidence: 0, warnings: ['CSV is empty.']};
  const headers = data[0].map(h => h.toLowerCase().replace(/[\s-]+/g, '_'));
  const hasHeader = headers.some(h => ['quantity','qty'].includes(h)) && headers.some(h => ['name','food_name','item','food'].includes(h));
  const aliases = new Map([['food_name','name'],['food','name'],['item','name'],['qty','quantity'],
    ['storage_requirement','storage'],['location','area'],['pickup_area','area'],['desc','description']]);
  if (hasHeader && new Set(headers.map(h=>aliases.get(h) ?? h)).size !== headers.length)
    return {candidates:[],confidence:0,warnings:['CSV contains duplicate or conflicting column names.']};
  const candidates: Partial<FoodListing>[] = [];
  const records = hasHeader ? data.slice(1) : data;
  if (records.length > 100) return {candidates: [], confidence: 0, warnings: ['Import at most 100 food items at a time.']};
  if (review && records.length > 50) warnings.push('Only the first 50 rows were read.');
  for (const [i, values] of records.slice(0,review ? 50 : 100).entries()) {
    if (hasHeader ? values.length !== headers.length : values.length > 3) {
      warnings.push(`Row ${i+1}: unexpected number of columns.`); continue;
    }
    const record = Object.fromEntries((hasHeader ? headers : ['name','quantity','category']).map((h,j)=>[h,values[j] ?? '']));
    const foodName = record.name || record.food_name || record.item || record.food;
    const rawQuantity = record.quantity || record.qty || '';
    const quantity = Number(rawQuantity);
    if (!foodName || foodName.length>120 || !/^(?:\d+|\d*\.\d{1,2})$/.test(rawQuantity) || !inventoryQuantity(quantity)) { warnings.push(`Row ${i+1}: a name and finite positive quantity are required.`); continue; }
    const categoryInput = (record.category || 'other').toLowerCase().replace(/\s+/g,'_');
    const category = FOOD_CATEGORIES.includes(categoryInput as FoodCategory) ? categoryInput as FoodCategory : 'other';
    const storageInput = (record.storage || record.storage_requirement || '').toLowerCase().replace(/[\s-]+/g,'_');
    if (!review && storageInput && !STORAGE_REQUIREMENTS.includes(storageInput as StorageRequirement)) {
      warnings.push(`Row ${i+1}: unsupported storage requirement.`); continue;
    }
    const storageRequirement = STORAGE_REQUIREMENTS.includes(storageInput as StorageRequirement) ? storageInput as StorageRequirement
      : category === 'dairy' ? 'refrigerated' : category === 'frozen' ? 'frozen' : category === 'prepared_meals' ? 'hot_holding' : 'ambient';
    const unit = (record.unit || 'kg').toLowerCase();
    if (!(FOOD_UNITS as readonly string[]).includes(unit)) { warnings.push(`Row ${i+1}: unsupported unit.`); continue; }
    const weight = record.weight_per_unit_kg;
    if (weight && (!/^(?:\d+|\d*\.\d{1,6})$/.test(weight) ||
        quantityInKg({unit:'pieces',weightPerUnitKg:Number(weight)},quantity) === null)) {
      warnings.push(`Row ${i+1}: invalid kilograms per unit.`); continue;
    }
    const specified = STORAGE_REQUIREMENTS.includes(storageInput as StorageRequirement);
    if (review && (!record.unit || !specified)) warnings.push('Confirm unit and storage for row ' + (i+2) + '.');
    candidates.push({foodName, quantity, unit: review && !record.unit ? undefined : unit, category,
      storageRequirement: review && !specified ? undefined : storageRequirement,
      ...(weight ? {weightPerUnitKg:Number(weight)} : {}),
      allergens: (record.allergens || '').split(';').map(s=>s.trim()).filter(Boolean),
      pickupArea: record.area || record.location || record.pickup_area || '',
      description: record.description || record.desc || '',
      // Dates and measured weights require donor review; never invent safe shelf life.
      ...(record.expires_at ? {expiresAt:record.expires_at} : {}),
      ...(record.safe_pickup_deadline ? {safePickupDeadline:record.safe_pickup_deadline} : {}),
    });
  }
  warnings.push('Review expiry, pickup deadline, allergens, storage and measured weight before posting. No food safety dates were inferred.');
  return { candidates, confidence: candidates.length ? 0.8 : 0, warnings };
}
