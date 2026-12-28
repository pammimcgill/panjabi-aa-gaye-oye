import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const REPO = 'pammimcgill/panjabi-aa-gaye-oye';
const ACCOUNT = '5abiaagayeoye';
const CAMPAIGN = 'archival-replacement-2026-12';
const IDS = [3,4,5,14,24,35,34,38,47,54,56];
const REPLACEMENTS = new Set(IDS.slice(0,6));
const SITE = 'https://panjabiaagayeoye.com';
const BASE = 'https://graph.facebook.com/v27.0';
const MIN_GAP = 20*3600000;
const sleep = ms => new Promise(r => setTimeout(r,ms));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const normalize = url => { const m = String(url||'').match(/instagram\.com\/(?:[^/]+\/)?p\/([\w-]+)\/?/); return m?.[1] || null; };
export function validate(plan) {
  if (plan.campaign !== CAMPAIGN || plan.account !== ACCOUNT || plan.approved !== true ||
      JSON.stringify(plan.posts.map(p=>p.issue)) !== JSON.stringify(IDS) ||
      plan.expires !== '2027-01-15T00:00:00Z') throw Error('Unexpected or unapproved campaign');
  const shortcodes = new Set(), captions = new Set();
  for (const [i,p] of plan.posts.entries()) {
    const when = Date.parse(p.notBefore);
    if (when !== Date.parse('2026-12-28T00:00:00Z') + i*86400000 ||
        (REPLACEMENTS.has(p.issue) ? (!normalize(p.previous) || shortcodes.has(normalize(p.previous))) : (p.previous !== null || !p.topicTitle)) ||
        !p.caption || p.caption.length>2200 || captions.has(p.caption) ||
        !Array.isArray(p.slides) || p.slides.length < 2 || p.slides.length>10) throw Error('Invalid manifest item '+p.issue);
    if(REPLACEMENTS.has(p.issue))shortcodes.add(normalize(p.previous)); captions.add(p.caption);
    for (const [j,s] of p.slides.entries()) {
      if (s.path !== '/instagram/archive-refresh-2026/'+p.issue+'/slide-'+String(j+1).padStart(2,'0')+'.jpg' ||
          !/^[0-9a-f]{64}$/.test(s.sha256) || !s.credit || !s.source?.startsWith('https://') || !s.alt) throw Error('Invalid slide '+p.issue);
    }
  }
  return plan;
}
export const marker=(type,issue)=>'[instagram-archive-refresh-2026:'+type+':'+issue+']';
export function chooseNext(plan, ledger, now) {
  const t=Date.parse(now);
  if (t >= Date.parse(plan.expires)) return null;
  for (const p of plan.posts) {
    const comments=ledger[p.issue]||[];
    if (comments.some(c=>c.body?.startsWith(marker('published',p.issue)))) continue;
    if (Date.parse(p.notBefore)>t) return null;
    const prior=plan.posts.flatMap(q=>(ledger[q.issue]||[]).filter(c=>c.body?.startsWith(marker('published',q.issue))));
    if (prior.some(c=>t-Date.parse(c.created_at)<MIN_GAP)) return null;
    return p;
  }
  return null;
}
function safeId(s){if(!/^\d+$/.test(String(s)))throw Error('Invalid Meta identifier');return String(s);}
async function jsonResponse(response,provider) {
  let data; try{data=await response.json();}catch{throw Error(provider+' invalid response HTTP '+response.status);}
  if(!response.ok || data.error) throw Error(provider+' HTTP '+response.status+(data.error?.code ? ' error code '+data.error.code : '')+(data.error?.error_subcode?' subcode '+data.error.error_subcode:''));
  return data;
}
export async function run({plan,env=process.env,now=new Date(),fetcher=fetch,pause=sleep,log=console.log}={}) {
  validate(plan);
  if (Date.parse(now)>=Date.parse(plan.expires)) {log('Campaign expired; no publishing.');return {skipped:'expired'};}
  for(const p of plan.posts)for(const s of p.slides) {
    const bytes=await readFile('public'+s.path);
    if(hash(bytes)!==s.sha256 || bytes[0]!==0xff || bytes[1]!==0xd8)throw Error('Local image integrity failure '+s.path);
  }
  if(env.DRY_RUN==='1'){log('Dry run verified eleven approved carousels; no network or publishing.');return {dryRun:true};}
  if(env.GITHUB_REPOSITORY!==REPO || !env.GITHUB_TOKEN || !env.INSTAGRAM_ACCESS_TOKEN || !env.INSTAGRAM_USER_ID)throw Error('Repository identity or configured credentials missing.');
  const uid=safeId(env.INSTAGRAM_USER_ID);
  async function gh(path,body) {
    const res=await fetcher('https://api.github.com/repos/'+REPO+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+env.GITHUB_TOKEN,Accept:'application/vnd.github+json','Content-Type':'application/json','X-GitHub-Api-Version':'2022-11-28'},...(body?{body:JSON.stringify({body})}:{})});
    return jsonResponse(res,'GitHub');
  }
  async function meta(path,params={},method='GET') {
    const form=new URLSearchParams({...params,access_token:env.INSTAGRAM_ACCESS_TOKEN});
    return jsonResponse(await fetcher(BASE+path+(method==='GET'?'?'+form:''),method==='POST'?{method,body:form}:{method}), 'Instagram');
  }
  const ledger={};
  for(const p of plan.posts) {
    ledger[p.issue]=[];
    for(let page=1;page<=20;page++){
      const comments=await gh('/issues/'+p.issue+'/comments?per_page=100&page='+page);
      if(!Array.isArray(comments))throw Error('Invalid ledger response');
      ledger[p.issue].push(...comments); if(comments.length<100)break;
      if(page===20)throw Error('Ledger pagination limit; stop to prevent duplicates');
    }
  }
  const post=chooseNext(plan,ledger,now);
  if(!post){log('Nothing due, or all eleven have been published.');return {skipped:'not_due'};}
  const profile=await meta('/'+uid,{fields:'id,username'});
  if(profile.username!==ACCOUNT || String(profile.id)!==uid)throw Error('Unexpected Instagram account; nothing published.');
  const recent=await meta('/'+uid+'/media',{fields:'id,caption,permalink,timestamp,media_type',limit:'100'});
  if(!Array.isArray(recent.data))throw Error('Invalid media response');
  const matched=recent.data.filter(x=>x.caption===post.caption);
  if(matched.length>1)throw Error('More than one matching carousel; reconcile before posting');
  const old=post.previous && recent.data.find(x=>normalize(x.permalink)===normalize(post.previous));
  const publishedComment=(info)=>marker('published',post.issue)+'\nVerified carousel: '+info.permalink+'\nMedia ID: '+info.id+(post.previous ? '\nReplaces (archive separately only): '+post.previous : '\nAdditional history story; no prior post to archive.');
  async function verify(id) {
    const info=await meta('/'+safeId(id),{fields:'id,caption,media_type,permalink,children{id}'});
    if(info.caption!==post.caption || info.media_type!=='CAROUSEL_ALBUM' ||
       !normalize(info.permalink) || normalize(info.permalink)===normalize(post.previous) ||
       info.children?.data?.length!==post.slides.length)throw Error('Published item not yet verified; review intent ledger.');
    return info;
  }
  if(matched.length===1){
    const info=await verify(matched[0].id);
    await gh('/issues/'+post.issue+'/comments',publishedComment(info));
    log('Recovered already-published carousel: '+info.permalink);
    return {published:true,recovered:true,issue:post.issue,permalink:info.permalink};
  }
  if(ledger[post.issue].some(c=>c.body?.startsWith(marker('intent',post.issue))))throw Error('Unresolved publish intent: review before retrying to avoid duplicate.');
  if(post.previous && !old)throw Error('Previous carousel not visible in account media; confirm before posting replacement.');
  if(!post.previous) {
    // Additional topics were approved after the six replacements. Stop if the
    // recent list is incomplete or already contains this article title/link.
    if(recent.paging?.next)throw Error('Account media list is incomplete; review additional topic before posting.');
    const fold=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[‘’]/g,"'");
    if(recent.data.some(x=>fold(x.caption).includes(fold(post.topicTitle)) || new RegExp('/history/'+post.issue+'(?:-|/|\\b)').test(x.caption||'')))
      throw Error('Possible pre-existing post about this article; review before publishing.');
  }
  // The deployed image must be byte-identical to the owner-reviewed original layout.
  for(const s of post.slides){
    let ok=false;
    for(let attempt=0;attempt<20;attempt++){
      try{const r=await fetcher(SITE+s.path,{redirect:'error'});
        const bytes=new Uint8Array(await r.arrayBuffer());
        if(r.ok && /^image\/jpeg/i.test(r.headers.get('content-type')||'') && hash(bytes)===s.sha256){ok=true;break;}
      }catch{}
      await pause(10000);
    }
    if(!ok)throw Error('Approved image not deployed/byte-identical: '+s.path);
  }
  async function waitReady(id) {
    for(let n=0;n<30;n++){
      const st=await meta('/'+safeId(id),{fields:'status_code'});
      if(st.status_code==='FINISHED')return;
      if(['ERROR','EXPIRED'].includes(st.status_code))throw Error('Meta rejected media preparation: '+st.status_code);
      await pause(4000);
    }
    throw Error('Meta media preparation timed out');
  }
  const children=[];
  for(const s of post.slides) {
    const child=await meta('/'+uid+'/media',{image_url:SITE+s.path,is_carousel_item:'true'},'POST');
    await waitReady(child.id);children.push(safeId(child.id));
  }
  const container=await meta('/'+uid+'/media',{media_type:'CAROUSEL',children:children.join(','),caption:post.caption},'POST');
  await waitReady(container.id);
  // Intent must durably exist BEFORE the only call that can create a public post.
  // If that call has an ambiguous response, subsequent runs reconcile rather than auto-retry.
  await gh('/issues/'+post.issue+'/comments',marker('intent',post.issue)+'\nApproved '+(post.previous ? 'replacement for '+post.previous : 'additional carousel for issue #'+post.issue)+'\nContainer: '+safeId(container.id));
  const published=await meta('/'+uid+'/media_publish',{creation_id:safeId(container.id)},'POST');
  let info;
  for(let n=0;n<8;n++){try{info=await verify(published.id);break;}catch{await pause(5000);}}
  if(!info)throw Error('Publication may have succeeded; confirm via ledger before retrying.');
  await gh('/issues/'+post.issue+'/comments',publishedComment(info));
  log('Verified new carousel for history issue #'+post.issue+': '+info.permalink);
  return {published:true,issue:post.issue,permalink:info.permalink};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const plan=JSON.parse(await readFile('editorial/social/archive-refresh-2026.json','utf8'));
  await run({plan}).catch(err=>{console.error(err.message);process.exitCode=1;});
}

