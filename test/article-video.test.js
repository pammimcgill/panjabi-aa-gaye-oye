import test from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown, parseHistoryIssue, articlePage } from '../src/articles.js';

test('explicit standalone YouTube video block embeds a privacy-enhanced responsive player and direct fallback', () => {
  const issue = {number:56, title:'Paldi', body:'### Article\n\nWatch this modern dramatization.\n\n[Video: Paldi – Punjabi (Historica Canada)](https://youtu.be/qW3LEoCUPu4)\n\n[English version](https://www.youtube.com/watch?v=gmXzagGJ1EQ)', created_at:'2026-12-27T00:00:00Z'};
  const html = articlePage(parseHistoryIssue(issue));
  assert.match(html, /<figure class="community-video article-video">/);
  assert.match(html, /src="https:\/\/www.youtube-nocookie.com\/embed\/qW3LEoCUPu4"/);
  assert.match(html, /href="https:\/\/www.youtube.com\/watch\?v=qW3LEoCUPu4"/);
  assert.match(html, /href="https:\/\/www.youtube.com\/watch\?v=gmXzagGJ1EQ"/);
  assert.equal((html.match(/<iframe /g) || []).length, 1);
  assert.doesNotMatch(html, /autoplay/);
});
test('only explicit valid HTTPS YouTube video URLs are embedded; captions escaped', () => {
  for (const url of [
    'https://youtube.com.evil.test/watch?v=qW3LEoCUPu4',
    'https://www.youtube.com@evil.test/watch?v=qW3LEoCUPu4',
    'https://www.youtube.com/watch?v=bad',
    'https://youtu.be/qW3LEoCUPu4/extra',
    'http://www.youtube.com/watch?v=qW3LEoCUPu4',
    'https://example.org/video'
  ]) assert.doesNotMatch(renderMarkdown(`[Video: Example](${url})`), /<iframe/);
  assert.doesNotMatch(renderMarkdown('See [Video: Example](https://youtu.be/qW3LEoCUPu4) here.'), /<iframe/);
  assert.doesNotMatch(renderMarkdown('[A normal link](https://youtu.be/qW3LEoCUPu4)'), /<iframe/);
  assert.match(renderMarkdown('[Video: <script>alert](https://www.youtube.com/watch?v=qW3LEoCUPu4)'), /title="&lt;script&gt;alert"/);
});
