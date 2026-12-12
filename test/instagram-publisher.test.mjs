import test from 'node:test';
import assert from 'node:assert/strict';
import { approvePost, graphClient, previewHtml, processOne, revisionFor, validatePost, verifyAssets } from '../scripts/instagram-publisher.mjs';

const jpeg = { commit: 'a'.repeat(40), path: 'instagram-media/series/one.jpg', sha256: 'b'.repeat(64), altText: 'A pier' };
const post = { id: 'sample', type: 'image', caption: 'History <b> & story', scheduledAt: '2026-12-05T20:00:00.000Z', aiGenerated: true, assets: [jpeg] };
const today = new Date('2026-12-05T21:00:00.000Z');
const approved = () => approvePost({ posts: [] }, post, revisionFor(post), 'reviewer');
const expectedId = '17841452446234060';

test('requires approval of the exact preview and rejects mutable media paths', () => {
  assert.match(previewHtml(post), /History &lt;b&gt; &amp; story/);
  assert.match(previewHtml(post), new RegExp(revisionFor(post)));
  assert.throws(() => approvePost(approved(), { ...post, caption: 'changed' }, revisionFor(post), 'reviewer'), /revision/);
  assert.throws(() => approvePost(approved(), { ...post, id: 'duplicate' }, revisionFor({ ...post, id: 'duplicate' }), 'reviewer'), /registered/);
  assert.throws(() => validatePost({ ...post, assets: [{ ...jpeg, path: 'instagram-media/../one.jpg' }] }), /immutable/);
});

test('rejects media when the approved content hash disagrees', async () => {
  await assert.rejects(() => verifyAssets(post, async () => new Response(Uint8Array.of(255, 216, 255, 0))), /differ/);
});

test('creates and publishes image, carousel and reel containers on Graph v27', async () => {
  for (const type of ['image', 'carousel', 'reel']) {
    const calls = [];
    const client = graphClient({ token: 'mock-token', userId: expectedId, fetcher: async (address, init) => {
      const url = new URL(address);
      assert.equal(url.origin, 'https://graph.facebook.com');
      assert.equal(url.searchParams.has('access_token'), false);
      assert.equal(init.redirect, 'error');
      calls.push([url.pathname, init.method, Object.fromEntries(init.body ?? [])]);
      if (url.pathname.endsWith('/media')) return Response.json({ id: String(calls.length) });
      if (url.pathname.endsWith('/media_publish')) return Response.json({ id: '209' });
      if (url.pathname.endsWith(expectedId)) return Response.json({ id: expectedId, username: '5abiaagayeoye' });
      return Response.json({ status_code: 'FINISHED' });
    } });
    const assets = type === 'carousel' ? [jpeg, { ...jpeg, path: 'instagram-media/series/two.jpg' }]
      : type === 'reel' ? [{ ...jpeg, path: 'instagram-media/series/demo.mp4', altText: '' }] : [jpeg];
    await client.verifyAccount();
    const container = await client.prepare(validatePost({ ...post, type, assets }));
    assert.equal(await client.publish(container), '209');
    const creates = calls.filter(([path]) => path === '/v27.0/' + expectedId + '/media');
    assert.equal(creates.length, type === 'carousel' ? 3 : 1);
    const parent = creates.at(-1)[2];
    assert.equal(parent.is_ai_generated, 'true');
    assert.equal(parent.caption, post.caption);
    if (type === 'carousel') {
      assert.deepEqual(creates.slice(0, 2).map(([, , args]) => args.is_carousel_item), ['true', 'true']);
      assert.equal(parent.children, '2,4');
    }
    if (type === 'reel') assert.equal(parent.media_type, 'REELS');
    if (type === 'image') assert.equal(parent.alt_text, jpeg.altText);
  }
});

function memory(initial) {
  let state = structuredClone(initial);
  let version = 1;
  return {
    async read() { return { state: structuredClone(state), version }; },
    async write(update, expected) {
      if (expected !== version) throw Error('Concurrent write');
      state = structuredClone(update);
      return ++version;
    },
  };
}

test('scheduled approval publishes once even under concurrent processing', async () => {
  const store = memory(approved());
  let publishes = 0;
  const client = { verifyAccount: async () => {}, prepare: async () => '91',
    publish: async () => { publishes++; return '92'; }, permalink: async () => 'https://www.instagram.com/p/sample/' };
  const verify = async () => {};
  assert.equal(await processOne(store, client, { now: new Date('2026-12-05T19:00:00Z'), verify }), null);
  const results = await Promise.allSettled([processOne(store, client, { now: today, verify }), processOne(store, client, { now: today, verify })]);
  assert.ok(results.some(result => result.value?.status === 'published'));
  assert.equal(await processOne(store, client, { now: today, verify }), null);
  assert.equal(publishes, 1);
  assert.equal((await store.read()).state.posts[0].permalink, 'https://www.instagram.com/p/sample/');
});

test('ambiguous publish holds the recorded container and never retries', async () => {
  const store = memory(approved());
  const verify = async () => {};
  let calls = 0;
  const client = { verifyAccount: async () => {}, prepare: async () => '91',
    publish: async () => { calls++; throw Error('timeout'); } };
  await assert.rejects(() => processOne(store, client, { now: today, verify }), /timeout/);
  assert.equal(await processOne(store, client, { now: today, verify }), null);
  const { state } = await store.read();
  assert.equal(state.posts[0].status, 'needs-reconciliation');
  assert.equal(state.posts[0].containerId, '91');
  assert.equal(calls, 1);
});
