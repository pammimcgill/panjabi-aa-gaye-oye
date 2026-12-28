import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { validate, chooseNext, marker, run } from '../scripts/instagram-archive-refresh.mjs';
const plan=JSON.parse(await readFile('editorial/social/archive-refresh-2026.json','utf8'));
const at='2026-12-28T01:00:00Z';
test('exact six replacements plus five approved additional carousels',()=>{
  assert.equal(validate(plan).posts.length,11);
  assert.throws(()=>validate({...plan,approved:false}));
  assert.throws(()=>validate({...plan,posts:plan.posts.slice(1)}));
  assert.ok(plan.posts.slice(6).every(p=>p.previous===null));
  const wrong=structuredClone(plan);wrong.posts[6].previous=plan.posts[0].previous;assert.throws(()=>validate(wrong));
  const bad=structuredClone(plan);bad.posts[0].slides[0].path='/bad.jpg';
  assert.throws(()=>validate(bad));
});
test('dry run verifies every reviewed JPG without credentials or network',async()=>{
  const r=await run({plan,now:new Date(at),env:{DRY_RUN:'1'},fetcher:()=>{throw Error('network called')}});
  assert.equal(r.dryRun,true);
});
test('staggering, expiry, and published ledger',()=>{
  assert.equal(chooseNext(plan,{},at).issue,3);
  const ledger={3:[{body:marker('published',3),created_at:at}]};
  assert.equal(chooseNext(plan,ledger,'2026-12-28T23:00:00Z'),null);
  assert.equal(chooseNext(plan,ledger,'2026-12-29T01:00:00Z').issue,4);
  assert.equal(chooseNext(plan,ledger,'2027-01-15T00:00:00Z'),null);
});
const env={GITHUB_REPOSITORY:'pammimcgill/panjabi-aa-gaye-oye',GITHUB_TOKEN:'testing',INSTAGRAM_ACCESS_TOKEN:'testing',INSTAGRAM_USER_ID:'123'};
const j=x=>new Response(JSON.stringify(x),{headers:{'content-type':'application/json'}});
function mock({username='5abiaagayeoye',intent=false,ambiguous=false,recover=false,old=true,issue=3,priorPublished=[],topicConflict=false}={}) {
  let counter=100,posted=false,intentWritten=false,ledgerWritten=false;
  const first=plan.posts.find(p=>p.issue===issue);
  const newMedia={id:'999',caption:first.caption,media_type:'CAROUSEL_ALBUM',permalink:'https://www.instagram.com/p/NEW123/',children:{data:first.slides.map((_,i)=>({id:String(900+i)}))}};
  let publishCalls=0;
  const fetcher=async (u,init={})=>{
    const url=new URL(u); const path=url.pathname;
    if(url.hostname==='api.github.com') {
      if(init.method==='POST'){
        let b=JSON.parse(init.body).body;
        if(b.startsWith(marker('intent',issue)))intentWritten=true;
        if(b.startsWith(marker('published',issue)))ledgerWritten=true;
        return j({id:1000});
      }
      const n=Number(path.match(/issues\/(\d+)\//)?.[1]);
      if(priorPublished.includes(n))return j([{body:marker('published',n),created_at:'2026-12-28T00:00:00Z'}]);
      return j(intent&&n===issue?[{body:marker('intent',issue)}]:[]);
    }
    if(url.hostname==='panjabiaagayeoye.com'){
      return new Response(await readFile('public'+path),{headers:{'content-type':'image/jpeg'}});
    }
    assert.equal(url.hostname,'graph.facebook.com');
    if(path==='/v27.0/123')return j({id:'123',username});
    if(path==='/v27.0/123/media'&&init.method!=='POST'){
      return j({data:[...(old?[{id:'666',caption:'old',permalink:first.previous}]:[]),...(recover?[newMedia]:[]),...(topicConflict?[{id:'777',caption:first.topicTitle,permalink:'https://www.instagram.com/p/PREV123/'}]:[])]});
    }
    if(path==='/v27.0/123/media'&&init.method==='POST')return j({id:String(++counter)});
    if(path==='/v27.0/123/media_publish'){
      assert.ok(intentWritten,'publish only after intent is recorded');
      publishCalls++;posted=true;
      if(ambiguous)throw Error('lost response');
      return j({id:'999'});
    }
    if(path==='/v27.0/999')return j(newMedia);
    return j({status_code:'FINISHED'});
  };
  return {fetcher,status:()=>({publishCalls,posted,intentWritten,ledgerWritten})};
}
test('verify and record actual published carousel, only one per run',async()=>{
  const a=mock();
  const r=await run({plan,env,now:new Date(at),fetcher:a.fetcher,pause:async()=>{}});
  assert.equal(r.issue,3);assert.equal(r.permalink,'https://www.instagram.com/p/NEW123/');
  assert.deepEqual(a.status(),{publishCalls:1,posted:true,intentWritten:true,ledgerWritten:true});
});
test('unexpected account or missing prior post never publishes',async()=>{
  for(const a of [mock({username:'wrong'}),mock({old:false})]){
    await assert.rejects(run({plan,env,now:new Date(at),fetcher:a.fetcher}));
    assert.equal(a.status().publishCalls,0);
  }
});
test('ambiguous publication stops; existing intent prevents retry, exact match can recover',async()=>{
  const a=mock({ambiguous:true});
  await assert.rejects(run({plan,env,now:new Date(at),fetcher:a.fetcher,pause:async()=>{}}));
  assert.equal(a.status().publishCalls,1);assert.equal(a.status().ledgerWritten,false);
  const b=mock({intent:true});
  await assert.rejects(run({plan,env,now:new Date(at),fetcher:b.fetcher,pause:async()=>{}}),/Unresolved publish intent/);
  assert.equal(b.status().publishCalls,0);
  const c=mock({intent:true,recover:true});
  const r=await run({plan,env,now:new Date(at),fetcher:c.fetcher,pause:async()=>{}});
  assert.equal(r.recovered,true);assert.equal(c.status().publishCalls,0);assert.equal(c.status().ledgerWritten,true);
});


test('new carousels wait for all six and require no old permalink',async()=>{
 const now=new Date('2027-01-03T01:00:00Z'), priorPublished=plan.posts.slice(0,6).map(p=>p.issue);
 const a=mock({issue:34,old:false,priorPublished});
 const r=await run({plan,env,now,fetcher:a.fetcher,pause:async()=>{}});
 assert.equal(r.issue,34);assert.equal(a.status().publishCalls,1);
 const b=mock({issue:34,old:false,priorPublished,topicConflict:true});
 await assert.rejects(run({plan,env,now,fetcher:b.fetcher,pause:async()=>{}}),/Possible pre-existing post/);
 assert.equal(b.status().publishCalls,0);
});
