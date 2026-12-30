import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
const REPO='pammimcgill/panjabi-aa-gaye-oye', BRANCH='publish-paldi-reel-20261230', ACCOUNT='5abiaagayeoye';
const PATH='media/reels/paldi-punjabi-hd-1080p.mp4', SHA='c5c839001754f0507e036cb6c8caf56a87ef19cf492acd1be47b4cea2a281a9b';
const caption="Two Paldis, one story | Punjabi narration: elevenlabs.io\n\nDid you know Paldi on Vancouver Island was named after a village in Punjab?\n\nMayo Singh Manhas came to Canada, worked in the lumber industry and helped establish a mill and a community where families of different backgrounds lived side by side. In 1936 the settlement took the name of his home village.\n\nOne Paldi gave them roots. The other became home.\n\nHistorical photographs: Cowichan Valley Museum & Archives, via the South Asian Canadian Digital Archive and Wikimedia Commons. The sawmill working scene is an AI illustration, not historical footage of Mayo Singh. Punjabi narration is AI-generated using elevenlabs.io.\n\nHistorical sources: https://panjabiaagayeoye.com/history/56-paldi-a-punjabi-mill-town-on-vancouver-island\n\n#Paldi #PunjabiHistory #VancouverIsland #SikhHistory #Punjab";
const e=process.env, uid=String(e.INSTAGRAM_USER_ID||'');
if(e.GITHUB_REPOSITORY!==REPO || e.GITHUB_REF!=='refs/heads/'+BRANCH || !/^\d+$/.test(uid) || !e.INSTAGRAM_ACCESS_TOKEN || !e.GITHUB_TOKEN) throw Error('Repository, branch, or credential verification failed');
const safeId=id=>{if(!/^\d+$/.test(String(id)))throw Error('Invalid Instagram id');return String(id)};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const hash=b=>createHash('sha256').update(b).digest('hex');
async function json(res,service) {
  let data; try{data=await res.json()}catch{throw Error(service+' returned invalid JSON status '+res.status)}
  if(!res.ok || data.error) {
    let error=data.error||{};
    console.error(service+' HTTP '+res.status+' code '+String(error.code||'')+' subcode '+String(error.error_subcode||''));
    throw Error(service+' API rejected the request');
  }
  return data;
}
async function meta(path,params={},method='GET') {
  const body=new URLSearchParams({...params,access_token:e.INSTAGRAM_ACCESS_TOKEN});
  return json(await fetch('https://graph.facebook.com/v27.0'+path+(method==='GET'?'?'+body:''),method==='POST'?{method,body}:{method}),'Instagram');
}
async function gh(path,body) {
  return json(await fetch('https://api.github.com/repos/'+REPO+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+e.GITHUB_TOKEN,Accept:'application/vnd.github+json','Content-Type':'application/json','X-GitHub-Api-Version':'2022-11-28'},...(body?{body:JSON.stringify({body})}:{})}),'GitHub');
}
let ledger=[];
for(let page=1;page<=20;page++){const c=await gh('/issues/56/comments?per_page=100&page='+page);if(!Array.isArray(c))throw Error('Invalid issue ledger');ledger.push(...c);if(c.length<100)break;if(page===20)throw Error('Ledger incomplete');}
const intent='<!-- instagram-paldi-reel-v1:intent -->';
const done='<!-- instagram-paldi-reel-v1:published -->';
const profile=await meta('/'+uid,{fields:'id,username'});
if(profile.username!==ACCOUNT || String(profile.id)!==uid)throw Error('Unexpected Instagram account');
const recent=await meta('/'+uid+'/media',{fields:'id,caption,permalink,media_type,media_product_type',limit:'100'});
if(!Array.isArray(recent.data))throw Error('Invalid media response');
const matched=recent.data.filter(x=>x.caption===caption);
if(matched.length>1)throw Error('Multiple exact captions; reconcile before publishing');
async function verify(id){
 const info=await meta('/'+safeId(id),{fields:'id,caption,media_type,media_product_type,permalink'});
 if(info.caption!==caption || info.media_type!=='VIDEO' || info.media_product_type!=='REELS' || !/^https:\/\/(www\.)?instagram\.com\/(reel|p)\/[\w-]+\/?$/.test(info.permalink||''))throw Error('Reel not verified');
 return info;
}
async function record(info) {
 if(!ledger.some(c=>c.body?.startsWith(done)))await gh('/issues/56/comments',done+'\nVerified noncommercial educational reel: '+info.permalink+'\nMedia ID: '+info.id+'\nApproved video SHA-256: '+SHA);
 console.log('VERIFIED_REEL '+info.permalink+' '+info.id);
}
if(matched.length===1){await record(await verify(matched[0].id));process.exit(0)}
if(ledger.some(c=>c.body?.startsWith(intent)||c.body?.startsWith(done)))throw Error('Unresolved or prior publish marker; reconcile before retry');
if(recent.paging?.next)throw Error('Recent media list incomplete: stop to avoid duplicate');
const raw='https://raw.githubusercontent.com/'+REPO+'/'+e.GITHUB_SHA+'/'+PATH;
if(hash(await readFile(PATH))!==SHA)throw Error('Checked-out asset not identical to approved reel');
let ok=false;
for(let n=0;n<8;n++){try{const r=await fetch(raw);const bytes=Buffer.from(await r.arrayBuffer());if(r.ok && hash(bytes)===SHA){console.log('Approved HD video byte verified, content type '+r.headers.get('content-type'));ok=true;break}}catch{}await pause(4000)}
if(!ok)throw Error('Public video source not byte verified');
const container=await meta('/'+uid+'/media',{media_type:'REELS',video_url:raw,caption,share_to_feed:'true',thumb_offset:'1000'},'POST');
const cid=safeId(container.id);
console.log('Created reel container '+cid);
let ready=false;
for(let n=0;n<50;n++){const o=await meta('/'+cid,{fields:'status_code'});if(o.status_code==='FINISHED'){ready=true;break}if(['ERROR','EXPIRED'].includes(o.status_code))throw Error('Instagram media preparation '+o.status_code);await pause(6000)}
if(!ready)throw Error('Instagram preparation timed out before publication');
await gh('/issues/56/comments',intent+'\nUser-approved HD Paldi educational reel; no monetization or advertising.\nContainer: '+cid+'\nApproved SHA-256: '+SHA);
const published=await meta('/'+uid+'/media_publish',{creation_id:cid},'POST');
console.log('Publish returned media '+safeId(published.id));
let info;
for(let n=0;n<15;n++){try{info=await verify(published.id);break}catch{await pause(4000)}}
if(!info)throw Error('Publish may have succeeded: reconcile existing intent, do not retry automatically');
await record(info);
