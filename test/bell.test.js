import test from 'node:test';
import assert from 'node:assert/strict';
import { EVENT_SOURCES } from '../src/config.js';
import { bellEvent, bellPerformance, bellPriceRange } from '../src/bell.js';
import { collectBellSource } from '../src/collectors.js';
import { eventPage, rowToEvent } from '../src/events.js';
import worker from '../src/worker.js';
import { createDb } from '../tests-support/d1-shim.js';

const source=EVENT_SOURCES.find(s=>s.key==='bell');
const royal=(when,id)=>({id,name:'Royal Academy - '+when+' Show',htmlDescription:'<div>Royal Academy - Colours of Punjab</div>'});
const band=(amount,name='Standard',isBandDefault=true)=>({amount,ticketType:{name},isBandDefault});

test('Bell uses the actual performance ID and UTC field, not the bundle or server time zone',()=>{
  const input=royal('Evening','53201A');
  const e=bellEvent(input,source);
  const p=bellPerformance(e,{id:'66601AG',start:'2026-12-19T18:30:00',startUtc:'2026-12-20T01:30:00'});
  assert.equal(p.title,'Colours of Punjab: Evening Show');
  assert.equal(p.startsAt,'2026-12-20T01:30:00.000Z');
  assert.equal(p.url,'https://www.bellperformingartscentre.com/choose-seats/?id=66601');
  assert.equal(bellPerformance(e,{id:'66601AG',startUtc:'2026-12-20T01:30:00',cancelled:true}),null);
  assert.equal(bellEvent({...input,name:'Royal Academy - All Day Pass'},source),null);
  assert.equal(bellEvent({id:'1001A',name:'Holiday Pops'},source),null);
});

test('Bell price tiers exclude nonstandard tickets, retain ranges and do not invent free prices',()=>{
  assert.deepEqual(bellPriceRange({prices:[band(40.95),band(317.6),band(1,'Student'),band(2,'Standard',false),band(null),band('0')]}),{min:40.95,max:317.6,currency:'CAD'});
  assert.equal(bellPriceRange({prices:[band(null),band(0,'Youth')]}),null);
  assert.deepEqual(bellPriceRange({prices:[band(0)]}),{min:0,max:0,currency:'CAD'});
});

test('Bell collector stores two same-day shows, keeps missing price blank, and renders detail without SEO offers',async t=>{
  const db=await createDb(); if(!db) return t.skip('Node SQLite unavailable');
  const future=new Date(Date.now()+10*86400000).toISOString().slice(0,10);
  const day=royal('Afternoon','53001A'), night=royal('Evening','53201A');
  const listings=[day,night,{...night,id:'56001A',name:'Royal Academy - All Day Pass'}]
    .map(row=>({...row,firstInstanceDateTimeUtc:future+'T19:00:00Z',lastInstanceDateTimeUtc:future+'T21:00:00Z'}));
  const fetches=[];
  t.mock.method(globalThis,'fetch',async url=>{
    fetches.push(String(url));
    if(url===source.url) return Response.json(listings);
    if(url.includes('/53001A/instances')) return Response.json([{id:'66401A',startUtc:future+'T19:00:00',isOnSale:true}]);
    if(url.includes('/53201A/instances')) return Response.json([{id:'66601A',startUtc:future+'T23:00:00Z',isOnSale:true}]);
    if(url.includes('/66401A/price-list')) return Response.json({prices:[band(35)]});
    if(url.includes('/66601A/price-list')) return new Response('unavailable',{status:503});
    throw Error('Unexpected fetch: '+url);
  });
  const run={fetches:0,limit:5};
  const result=await collectBellSource(db,source,run);
  assert.equal(result.count,2);
  assert.equal(run.fetches,5);
  assert.match(result.note,/ticket price request/);
  assert.ok(!fetches.some(url=>url.includes('56001A')));
  const response=await worker.fetch(new Request('https://example.com/api/events?q=Colours%20of%20Punjab'),{DB:db});
  const {events}=await response.json();
  assert.equal(events.length,2);
  assert.deepEqual(events.map(e=>e.ticketPrice),[{min:35,max:35,currency:'CAD'},null]);
  const withPrice=eventPage(events[0]);
  assert.match(withPrice,/Published standard ticket price: CAD \$35\.00/);
  assert.doesNotMatch(withPrice,/"offers":/);
  assert.doesNotMatch(eventPage(events[1]),/Published standard ticket price/);
  const existing=rowToEvent({id:'evt-old',title:'Older event',starts_at:future+'T20:00:00Z'});
  assert.equal(existing.ticketPrice,null);
});
