import test from 'node:test';
import assert from 'node:assert/strict';
import { EVENTBRITE_DATE_CORRECTIONS, normalizeEventbriteDates, repairEventbriteDates } from '../src/eventbrite-dates.js';
import { evaluateEvent, upsertEvents } from '../src/collectors.js';
import { eventPage, rowToEvent, dedupeEvents } from '../src/events.js';
import { createDb } from '../tests-support/d1-shim.js';
import worker from '../src/worker.js';

const source={key:'eventbrite',name:'Eventbrite',type:'ticketing',region:'Vancouver',allowPast:true};
const url=c=>'https://www.eventbrite.ca/e/bollywood-party-tickets-'+c.ticketId;
const raw=(c,start=c.oldStartsAt.slice(0,10))=>({title:'Bollywood New Year Party',description:'Bollywood DJ music',venue:'Venue',city:'Vancouver',url:url(c),sourceEventId:'https://www.eventbrite.ca/d/some-search/#99',startsAt:start,endsAt:'2027-01-01'});
function fixture(c){return {id:c.id,source_name:'Eventbrite',source_event_id:c.sourceEventId,url:url(c),starts_at:c.oldStartsAt,ends_at:c.oldStartsAt,title:'Bollywood New Year Party',region:'Vancouver',is_active:1,category:'nightlife'};}

test('date-only and unzoned Eventbrite listings cannot become invented afternoon shows',()=>{
  const unverified={...raw(EVENTBRITE_DATE_CORRECTIONS[0]),url:'https://www.eventbrite.ca/e/bollywood-tickets-12345'};
  assert.equal(evaluateEvent(unverified,source).reason,'eventbrite_time_unverified');
  assert.equal(evaluateEvent({...unverified,startsAt:'2026-12-31T21:00:00'},source).reason,'eventbrite_time_unverified');
  const timed=evaluateEvent({...unverified,startsAt:'2026-12-31T21:00:00-07:00'},source).event;
  assert.equal(timed.startsAt,'2027-01-01T04:00:00.000Z');
  assert.equal(timed.endsAt,null);
  assert.equal(normalizeEventbriteDates({...unverified,startsAt:'2026-12-31T21:00:00-07:00',endsAt:'2026-12-31T20:00:00-07:00'}).endsAt,'');
});

test('all seven organizer corrections preserve original IDs under date-only search and detail refreshes',()=>{
  for(const c of EVENTBRITE_DATE_CORRECTIONS){
    for(const input of [raw(c),raw(c,c.startsAt)]){
      const e=evaluateEvent(input,source).event;
      assert.equal(e.id,c.id);
      assert.equal(e.sourceEventId,c.sourceEventId);
      assert.equal(e.startsAt,c.startsAt);
      assert.equal(e.endsAt,c.endsAt);
    }
    const row=fixture(c);
    assert.equal(rowToEvent(row).startsAt,c.startsAt);
    assert.equal(rowToEvent({...row,url:'https://example.com/e/'+c.ticketId}).startsAt,c.oldStartsAt.slice(0,10));
  }
});

test('the detail shows venue-local date/time, accurate JSON-LD and original link',()=>{
  const c=EVENTBRITE_DATE_CORRECTIONS[0], e=rowToEvent(fixture(c));
  const html=eventPage(e,{origin:'https://example.com'});
  assert.match(html,/December 30, 2026 at 9:00 PM PCT/);
  assert.match(html,/Doors 9 PM; show 10 PM/);
  const data=JSON.parse(html.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)[1]);
  assert.equal(data.startDate,c.startsAt);
  assert.equal(data.endDate,c.endsAt);
  assert.equal(data.url,'https://example.com'+e.pageUrl);
  const seattle=EVENTBRITE_DATE_CORRECTIONS.at(-1);
  assert.match(eventPage(rowToEvent({...fixture(seattle),region:'Seattle'})),/December 31, 2026 at 8:30 PM PST/);
});

test('database repair is idempotent, scoped, keeps links, and a refresh updates rather than duplicates',async t=>{
  const db=await createDb();if(!db)return t.skip('Node SQLite unavailable');
  const insert=db.sqlite.prepare('INSERT INTO hub_events (id,title,category,region,starts_at,ends_at,url,source_name,source_event_id) VALUES (?,?,?,?,?,?,?,?,?)');
  for(const c of EVENTBRITE_DATE_CORRECTIONS){
    const f=fixture(c);
    insert.run(f.id,f.title,f.category,f.region,f.starts_at,f.ends_at,f.url,f.source_name,f.source_event_id);
  }
  insert.run('evt-unrelated','Unrelated','community','Seattle','2026-12-31T00:00:00.000Z',null,'https://www.eventbrite.com/e/other-tickets-123','Eventbrite','unrelated');
  await repairEventbriteDates(db);await repairEventbriteDates(db);
  for(const c of EVENTBRITE_DATE_CORRECTIONS){
    const r=db.sqlite.prepare('SELECT * FROM hub_events WHERE id=?').get(c.id);
    assert.equal(r.starts_at,c.startsAt);
    assert.equal(r.ends_at,c.endsAt);
    assert.equal(r.source_event_id,c.sourceEventId);
  }
  assert.equal(db.sqlite.prepare('SELECT starts_at FROM hub_events WHERE id=?').get('evt-unrelated').starts_at,'2026-12-31T00:00:00.000Z');
  const e=evaluateEvent(raw(EVENTBRITE_DATE_CORRECTIONS[0]),source).event;
  await upsertEvents(db,[e]);
  assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM hub_events').get().n,8);
  assert.equal(db.sqlite.prepare('SELECT starts_at FROM hub_events WHERE id=?').get(e.id).starts_at,e.startsAt);
  // Verify detail route, not just the helper.
  const response=await worker.fetch(new Request('https://example.com'+rowToEvent(db.sqlite.prepare('SELECT * FROM hub_events WHERE id=?').get(e.id)).pageUrl),{DB:db});
  assert.equal(response.status,200);
  assert.match(await response.text(),/December 30, 2026 at 9:00 PM PCT/);
});

test('other legacy search rows state the calendar date without making up a time',()=>{
  const e=rowToEvent({...fixture(EVENTBRITE_DATE_CORRECTIONS[1]),id:'evt-other',url:'https://www.eventbrite.ca/e/other-tickets-1234'});
  assert.equal(e.dateOnly,true);
  assert.equal(e.startsAt,'2026-12-31');
  assert.equal(e.endsAt,null);
  const html=eventPage(e);
  assert.match(html,/December 31, 2026 · Time to be confirmed/);
  assert.doesNotMatch(html,/4:00 PM/);
  assert.deepEqual(dedupeEvents([e,{...e,id:'evt-timed',dateOnly:false,startsAt:'2027-01-01T04:00:00.000Z'}]).map(e=>e.id),['evt-timed']);
});

test('distinct NYE parties in the same city at different venues survive deduplication',()=>{
 const sam={...rowToEvent({...fixture(EVENTBRITE_DATE_CORRECTIONS.at(-1)),region:'Seattle',city:'Seattle',venue:"Sam's Tavern"}),title:"Seattle Bollywood New Year's Night"};
 const el={...sam,id:'evt-m886am',title:"NEW YEAR'S EVE BOLLYWOOD PARTY | DJ Prashant | Seattle",venue:'El Corazón',startsAt:'2027-01-01T05:00:00.000Z',ticketUrl:'https://www.eventbrite.com/e/new-years-eve-bollywood-party-dj-prashant-seattle-tickets-2005084503726'};
 assert.deepEqual(dedupeEvents([sam,el]).map(e=>e.id),[sam.id,el.id]);
 assert.equal(dedupeEvents([sam,{...sam,id:'evt-other'}]).length,1);
});
