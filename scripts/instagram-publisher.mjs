import { createHash } from 'node:crypto';

export const repository = 'pammimcgill/panjabi-aa-gaye-oye';
export const account = '5abiaagayeoye';
const graph = 'https://graph.facebook.com/v27.0';
const sha256 = value => createHash('sha256').update(value).digest('hex');
const numericId = value => typeof value === 'string' && /^\d{1,30}$/.test(value);
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const postId = value => typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(value);

export function validatePost(input) {
  if (!input || !postId(input.id)) throw Error('Invalid post ID.');
  const { id, type, assets, caption, scheduledAt, aiGenerated } = input;
  if (!['image', 'carousel', 'reel'].includes(type)) throw Error('Invalid media type.');
  if (typeof caption !== 'string' || Array.from(caption).length > 2200)
    throw Error('Caption must be at most 2200 characters.');
  if (typeof scheduledAt !== 'string' || !Number.isFinite(Date.parse(scheduledAt)) ||
      new Date(scheduledAt).toISOString() !== scheduledAt)
    throw Error('Use a UTC scheduledAt value such as 2026-12-05T20:00:00.000Z.');
  if (typeof aiGenerated !== 'boolean') throw Error('Set aiGenerated explicitly.');
  if (!Array.isArray(assets) || (type === 'carousel' ? assets.length < 2 || assets.length > 10 : assets.length !== 1))
    throw Error('Provide one asset for an image or reel, or 2–10 carousel images.');
  const media = assets.map(asset => {
    const { commit, path, sha256: hash, altText = '' } = asset ?? {};
    const extension = type === 'reel' ? 'mp4' : 'jpg';
    if (typeof commit !== 'string' || !/^[a-f0-9]{40}$/.test(commit) || typeof path !== 'string' ||
        !new RegExp('^instagram-media/(?:[a-z0-9_-]+/)*[a-z0-9_-]+\\.' + extension + '$').test(path) || !digest(hash))
      throw Error('Assets must be immutable repository files with an exact commit and SHA-256.');
    if (typeof altText !== 'string' || Array.from(altText).length > 1000 || (type === 'reel' && altText))
      throw Error('Alt text is supported for images only, up to 1000 characters.');
    return { commit, path, sha256: hash, altText };
  });
  return { id, type, assets: media, caption, scheduledAt, aiGenerated };
}

export const revisionFor = post => sha256(JSON.stringify(validatePost(post)));
export const fingerprintFor = post => sha256(JSON.stringify([post.type, post.assets.map(asset => asset.sha256).sort()]));
export const assetUrl = asset => 'https://raw.githubusercontent.com/' + repository + '/' + asset.commit + '/' + asset.path;

const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;');

export function previewHtml(input) {
  const post = validatePost(input);
  const media = post.assets.map(asset => post.type === 'reel'
    ? '<video controls preload="metadata" src="' + assetUrl(asset) + '"></video>'
    : '<img src="' + assetUrl(asset) + '" alt="' + escape(asset.altText) + '">').join('\n');
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src https://raw.githubusercontent.com; media-src https://raw.githubusercontent.com; style-src \'unsafe-inline\'">' +
    '<title>Instagram review</title><style>body{max-width:58rem;margin:2rem auto;padding:0 1rem;font:1rem system-ui;background:#fff8ea;color:#18283c}' +
    'section{display:flex;gap:.75rem;overflow:auto;scroll-snap-type:x mandatory}img,video{width:min(75vw,21rem);height:auto;object-fit:contain;scroll-snap-align:start}' +
    'pre{white-space:pre-wrap;overflow-wrap:anywhere}code{overflow-wrap:anywhere}</style><main><h1>@' + account + '</h1><p>' +
    post.id + ' · ' + post.type + ' · ' + post.scheduledAt + '</p><p>Instagram AI label: ' + (post.aiGenerated ? 'On' : 'Off') +
    '</p><section aria-label="Post media" tabindex="0">' + media + '</section><pre>' + escape(post.caption) +
    '</pre><p>Approval revision <code>' + revisionFor(post) + '</code></p></main></html>';
}

export function approvePost(state, input, revision, actor) {
  const post = validatePost(input);
  if (revision !== revisionFor(post)) throw Error('Approval revision does not match this preview.');
  if (typeof actor !== 'string' || !actor) throw Error('Approval requires an identified reviewer.');
  const prior = state.posts.find(entry => entry.post.id === post.id);
  if (prior && prior.status !== 'approved') throw Error('This post already has a publish attempt.');
  const fingerprint = fingerprintFor(post);
  if (state.posts.some(entry => entry.post.id !== post.id && entry.fingerprint === fingerprint))
    throw Error('This media is already registered under another post ID.');
  const entry = { post, revision, fingerprint, status: 'approved', approvedBy: actor, approvedAt: new Date().toISOString() };
  state.posts = state.posts.filter(record => record.post.id !== post.id).concat(entry);
  return state;
}

export async function verifyAssets(post, fetcher = fetch) {
  for (const asset of post.assets) {
    const response = await fetcher(assetUrl(asset), { redirect: 'error', signal: AbortSignal.timeout(45000) });
    if (!response.ok || !response.body) throw Error('An approved asset is not publicly accessible.');
    const hash = createHash('sha256');
    let size = 0;
    let signature = Buffer.alloc(0);
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > (post.type === 'reel' ? 100 * 1024 ** 2 : 8 * 1024 ** 2))
        throw Error('Approved media exceeds the repository publisher size limit.');
      if (signature.length < 12) signature = Buffer.concat([signature, Buffer.from(chunk.subarray(0, 12 - signature.length))]);
      hash.update(chunk);
    }
    const formatMatches = post.type === 'reel' ? signature.subarray(4, 8).toString() === 'ftyp'
      : signature[0] === 255 && signature[1] === 216 && signature[2] === 255;
    if (!formatMatches || hash.digest('hex') !== asset.sha256)
      throw Error('Asset format or bytes differ from the approved manifest.');
  }
}

export function graphClient({ token, userId, fetcher = fetch, delay = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  if (!token || !numericId(userId)) throw Error('Instagram publishing secrets are missing or invalid.');
  async function request(path, params, write = false) {
    const url = new URL(graph + '/' + path);
    if (!write) url.search = new URLSearchParams(params);
    let response;
    try {
      response = await fetcher(url, {
        method: write ? 'POST' : 'GET',
        headers: { authorization: 'Bearer ' + token },
        body: write ? new URLSearchParams(params) : undefined,
        redirect: 'error', signal: AbortSignal.timeout(20000),
      });
    } catch { throw Error('Meta request did not return a response.'); }
    let result;
    try { result = await response.json(); } catch { throw Error('Meta returned a non-JSON response.'); }
    if (!response.ok || result?.error) {
      const code = Number.isSafeInteger(result?.error?.code) ? ' / Graph ' + result.error.code : '';
      throw Error('Meta HTTP ' + response.status + code + '.');
    }
    return result;
  }
  function requireId(value) {
    if (!numericId(value)) throw Error('Meta did not return a numeric identifier.');
    return value;
  }
  async function create(params) {
    return requireId((await request(userId + '/media', params, true)).id);
  }
  async function ready(id) {
    for (let attempts = 0; attempts < 15; attempts++) {
      const { status_code: status } = await request(id, { fields: 'status_code' });
      if (status === 'FINISHED') return;
      if (status !== 'IN_PROGRESS') throw Error('Meta container is not publishable.');
      await delay(8000);
    }
    throw Error('Meta container is still processing.');
  }
  return {
    async verifyAccount() {
      const result = await request(userId, { fields: 'id,username' });
      if (result.id !== userId || result.username !== account) throw Error('Meta returned an unexpected Instagram account.');
    },
    async prepare(post) {
      const label = post.aiGenerated ? { is_ai_generated: 'true' } : {};
      let id;
      if (post.type === 'carousel') {
        const children = [];
        for (const asset of post.assets) {
          const child = await create({ image_url: assetUrl(asset), is_carousel_item: 'true',
            ...(asset.altText && { alt_text: asset.altText }) });
          await ready(child);
          children.push(child);
        }
        id = await create({ media_type: 'CAROUSEL', children: children.join(','), caption: post.caption, ...label });
      } else {
        const [asset] = post.assets;
        id = await create({ ...(post.type === 'reel' ? { media_type: 'REELS', video_url: assetUrl(asset) }
          : { image_url: assetUrl(asset), ...(asset.altText && { alt_text: asset.altText }) }), caption: post.caption, ...label });
      }
      await ready(id);
      return id;
    },
    async publish(containerId) {
      return requireId((await request(userId + '/media_publish', { creation_id: requireId(containerId) }, true)).id);
    },
    async permalink(mediaId) {
      const result = await request(requireId(mediaId), { fields: 'permalink' });
      return typeof result.permalink === 'string' && /^https:\/\/www\.instagram\.com\/(?:p|reel)\/[\w-]+\/?$/.test(result.permalink)
        ? result.permalink : undefined;
    },
  };
}

export async function processOne(store, client, { now = new Date(), verify = verifyAssets } = {}) {
  const { state, version } = await store.read();
  const entry = state.posts.filter(record => record.status === 'approved' && Date.parse(record.post.scheduledAt) <= +now)
    .sort((a, b) => a.post.scheduledAt.localeCompare(b.post.scheduledAt))[0];
  if (!entry) return null;
  if (entry.revision !== revisionFor(entry.post) || entry.fingerprint !== fingerprintFor(entry.post))
    throw Error('Stored approval is inconsistent.');
  await verify(entry.post);
  await client.verifyAccount();
  entry.status = 'attempting';
  entry.attemptedAt = now.toISOString();
  let checkpoint = await store.write(state, version);
  try {
    entry.containerId = await client.prepare(entry.post);
    checkpoint = await store.write(state, checkpoint);
    entry.mediaId = await client.publish(entry.containerId);
    entry.status = 'published';
    checkpoint = await store.write(state, checkpoint);
  } catch (error) {
    // A failed response can follow a successful write. Fail closed and never automatically retry.
    if (!entry.mediaId) {
      entry.status = 'needs-reconciliation';
      await store.write(state, checkpoint).catch(() => {});
    }
    throw error;
  }
  const permalink = await client.permalink(entry.mediaId).catch(() => undefined);
  if (permalink) {
    entry.permalink = permalink;
    await store.write(state, checkpoint);
  }
  return entry;
}
