import { cleanText, safeDate } from './parsers.js';
import { screenEventIdentity } from './config.js';

export const BELL_ORIGIN = 'https://www.bellperformingartscentre.com';
const VENUE = 'Bell Performing Arts Centre';
const safeId = id => typeof id === 'string' && /^[A-Z0-9]{1,80}$/.test(id);

export function bellEvent(raw, source) {
  if (!safeId(raw?.id)) return null;
  const name = cleanText(raw.name || '');
  const description = cleanText(raw.htmlDescription || raw.description || '');
  // A bundle is a ticket product for existing performances, not a third performance.
  if (/\b(?:all[ -]day pass|both shows|bundle)\b/i.test(name)) return null;
  const title = /\bRoyal Academy\s*-\s*(?:Afternoon|Evening) Show\b/i.test(name)
    && /\bColours of Punjab\b/i.test(description)
    ? name.replace(/^Royal Academy\s*-\s*/i, 'Colours of Punjab: ') : name;
  const event = { title, description, city: source.city, venue: VENUE,
    venueAddress: '6250 144 St, Surrey, BC', imageUrl: raw.imageUrl || null };
  return screenEventIdentity(event, source).keep ? event : null;
}

export function bellPerformance(event, instance) {
  if (!safeId(instance?.id) || instance.cancelled) return null;
  const utc = String(instance.startUtc || '');
  if (!/^\d{4}-\d{2}-\d{2}T\d\d:\d\d:\d\d(?:\.\d+)?Z?$/i.test(utc)) return null;
  const startsAt = safeDate(utc.replace(/z$/i, '') + 'Z');
  if (!startsAt) return null;
  // Bell's public choose-seats URLs use the original numeric instance ID.
  const legacyId = instance.id.match(/^(\d+)(?:[A-Z]|$)/)?.[1];
  const url = legacyId ? `${BELL_ORIGIN}/choose-seats/?id=${legacyId}` : `${BELL_ORIGIN}/events/`;
  return { ...event, startsAt, url, sourceEventId: instance.id, idIsUnique: true };
}

export function bellPriceRange(priceList) {
  if (!Array.isArray(priceList?.prices)) return null;
  const prices = priceList.prices.filter(p => p?.isBandDefault === true
    && /^standard$/i.test(p.ticketType?.name?.trim() || '')
    && typeof p.amount === 'number' && Number.isFinite(p.amount) && p.amount >= 0)
    .map(p => p.amount);
  return prices.length ? { min: Math.min(...prices), max: Math.max(...prices), currency: 'CAD' } : null;
}
