// Eventbrite search JSON-LD can supply date-only values. Never turn those into
// midnight UTC (4 PM the previous day in Seattle). These seven one-off listings
// already had published links, so preserve their original source keys and IDs.
// Source: organizer ticket-page schedules, checked 2026-12-27. UTC uses the
// venue's local clock: Washington UTC-8 and British Columbia UTC-7.
const entries = [
  ['2006633577046','evt-ge3c5m','ca/d/canada--vancouver/bollywood/#6','2026-12-30','2026-12-31T04:00:00.000Z','2026-12-31T06:30:00.000Z','Doors 9 PM; show 10 PM.'],
  ['2004555987921','evt-1nhrwu','ca/d/canada--vancouver/punjabi/#5','2026-12-31','2027-01-01T05:00:00.000Z','2027-01-01T11:00:00.000Z'],
  ['2004674993871','evt-1gu2ivh','ca/d/canada--vancouver/bollywood/#19','2026-12-31','2027-01-01T04:00:00.000Z','2027-01-01T09:00:00.000Z'],
  ['2007916108131','evt-1w3lox0','ca/d/canada--vancouver/punjabi/#3','2026-12-31','2027-01-01T05:00:00.000Z','2027-01-01T09:00:00.000Z'],
  ['2007433699233','evt-el6inh','ca/d/canada--vancouver/bollywood/#2','2026-12-31','2027-01-01T03:00:00.000Z','2027-01-01T07:00:00.000Z'],
  ['2005066307300','evt-ev6d5k','com/d/wa--seattle/bollywood/#9','2026-12-31','2027-01-01T05:00:00.000Z','2027-01-01T11:00:00.000Z'],
  ['2007540997164','evt-1j12xxc','com/d/wa--seattle/bollywood/#1','2026-12-31','2027-01-01T04:30:00.000Z','2027-01-01T09:30:00.000Z','Doors/ticket sales 8 PM; listed event 8:30 PM; organizer says party starts 9 PM.']
];
export const EVENTBRITE_DATE_CORRECTIONS = entries.map(([ticketId,id,legacyPath,date,startsAt,endsAt,timeNote])=>{
  const oldStartsAt=date+'T00:00:00.000Z';
  return {ticketId,id,sourceEventId:'https://www.eventbrite.'+legacyPath+'|'+oldStartsAt,oldStartsAt,startsAt,endsAt,timeNote};
});
export function eventbriteTicketId(value){
  try {
    const u=new URL(value);
    if(!/^(?:www\.)?eventbrite\.(?:com|ca)$/i.test(u.hostname))return '';
    return u.pathname.match(/^\/e\/(?:[^/]+-tickets-)?(\d+)\/?$/i)?.[1]||'';
  }catch{return '';}
}
export const eventbriteCorrection=url=>EVENTBRITE_DATE_CORRECTIONS.find(c=>c.ticketId===eventbriteTicketId(url));
const explicitTime=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)&&Number.isFinite(Date.parse(value));
export function normalizeEventbriteDates(raw){
  const c=eventbriteCorrection(raw.url);
  // This ticket identifies a specific, verified one-off performance, not a
  // search-result position. Keep its already-published link across refreshes.
  if(c)return {...raw,startsAt:c.startsAt,endsAt:c.endsAt,sourceEventId:c.sourceEventId,idIsUnique:true};
  if(!explicitTime(raw.startsAt))return null;
  return {...raw,endsAt:explicitTime(raw.endsAt)&&Date.parse(raw.endsAt)>=Date.parse(raw.startsAt)?raw.endsAt:''};
}
export function correctedEventbriteRow(row){
  if(row.source_name!=='Eventbrite')return row;
  const c=eventbriteCorrection(row.url);
  if(!c||row.id!==c.id||row.source_event_id!==c.sourceEventId||row.starts_at!==c.oldStartsAt)return row;
  return {...row,starts_at:c.startsAt,ends_at:c.endsAt};
}
// Idempotent, narrowly matched repair of only the seven previously published
// rows. No deletion, toggling of active flags, or mutation of source IDs.
export async function repairEventbriteDates(db){
  const sql='UPDATE hub_events SET starts_at=?, ends_at=? WHERE source_name=? AND id=? AND source_event_id=? AND starts_at=? AND (url LIKE ? OR url LIKE ?)';
  await db.batch(EVENTBRITE_DATE_CORRECTIONS.map(c=>db.prepare(sql).bind(c.startsAt,c.endsAt,'Eventbrite',c.id,c.sourceEventId,c.oldStartsAt,'%/e/%-tickets-'+c.ticketId,'%/e/'+c.ticketId)));
}

// Only flag the known legacy search-index pattern, not valid midnight events
// from another source. Date-only rows retain their calendar date but no time.
export function legacyDateOnly(row){
  return row.source_name==='Eventbrite' && /^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/.test(row.starts_at||'')
    && /^https:\/\/www\.eventbrite\.(?:com|ca)\/d\/.*#\d+\|/.test(row.source_event_id||'')
    && (!row.ends_at || /T00:00:00\.000Z$/.test(row.ends_at));
}
