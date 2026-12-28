import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHistoryIssue, articlePage } from '../src/articles.js';
import { archivedPhoto, archivePhotoMarkup } from '../public/history-photo.js';
import { storyCard, renderHomeHistorySnapshot } from '../src/list-pages.js';
import worker from '../src/worker.js';
const historicalImage = {url:'https://archive.example/photo.jpg',caption:'Original portrait in 1908',credit:'City Archives',sourceUrl:'https://archive.example/record',license:'Public domain'};
const issue = {number:9,state:'open',title:'A sourced story',created_at:'2026-01-01T00:00:00Z',labels:[{name:'history'}],body:'### Article\n\nSource-backed history.\n\n### Cover image URL\n\nhttps://example.org/generated.jpg\n\n### Historical image URL\n\n'+historicalImage.url+'\n\n### Historical image caption\n\n'+historicalImage.caption+'\n\n### Historical image credit\n\n'+historicalImage.credit+'\n\n### Historical image source URL\n\n'+historicalImage.sourceUrl+'\n\n### Historical image license\n\n'+historicalImage.license};
const story={internal:true,url:'/history/9-a-sourced-story',title:issue.title,source:'Editorial desk',imageUrl:'https://example.org/generated.jpg',historicalImage};
test('adult detail and social metadata prefer original photo, never the generated cover',()=>{
 const a=parseHistoryIssue(issue);
 const html=articlePage(a,{origin:'https://site.test'});
 assert.match(html, /og:image" content="https:\/\/archive.example\/photo.jpg"/);
 assert.equal((html.match(/<img src="https:\/\/archive.example\/photo.jpg"/g)||[]).length,1);
 assert.ok(!html.includes('generated.jpg'));
});
test('list and homepage render real credited archive photo and no unverified cover',()=>{
 for(const page of [storyCard(story),renderHomeHistorySnapshot('<div id="historyFrontGrid"></div>',[story])]){
  assert.match(page,/archive-card-photo/); assert.match(page,/alt="Original portrait in 1908"/);assert.match(page,/Archive: City Archives/);assert.ok(!page.includes('generated.jpg'));
 }
 assert.ok(!storyCard({...story,historicalImage:null}).includes('generated.jpg'));
 assert.equal(archivePhotoMarkup({...story,historicalImage:{...historicalImage,sourceUrl:null}}),'');
 assert.equal(archivedPhoto({...story,historicalImage:{...historicalImage,url:'javascript:bad()'}}),null);
});
test('archive API returns historical photo, caption and provenance rather than cover',async()=>{
 const old=globalThis.fetch;globalThis.fetch=async()=>({ok:true,json:async()=>[issue]});
 const db={prepare:()=>({bind:()=>({all:async()=>({results:[]})})})};
 try{const res=await worker.fetch(new Request('https://site.test/api/history'),{GITHUB_REPO:'o/r',DB:db},{});const data=await res.json();
 assert.equal(data.items[0].imageUrl,historicalImage.url);
 assert.equal(data.items[0].historicalImage.credit,historicalImage.credit);
 assert.equal(data.items[0].historicalImage.sourceUrl,historicalImage.sourceUrl);
 }finally{globalThis.fetch=old;}
});
