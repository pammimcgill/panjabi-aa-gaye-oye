import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPrompt, validateDraft } from '../scripts/draft-lib.mjs';
import { readingMinutes } from '../src/articles.js';

const validDraft = words => ({
  Summary: 'A historical summary.',
  Article: Array(words).fill('word').join(' '),
  Sources: '- [Historical source](https://example.org/history)'
});

test('history drafts require a minimum six-minute article, not counting summary or sources', () => {
  assert.match(validateDraft(validDraft(1199))[0], /at least 1200/);
  assert.deepEqual(validateDraft(validDraft(1200)), []);
  assert.equal(readingMinutes(validDraft(1200).Article), 6);
});

test('automatic history drafting requests a substantial article without padding', () => {
  const { system } = buildPrompt({ title: 'Test history', region: 'pnw', angle: 'History' });
  assert.match(system, /1,200 to 1,600 words/);
  assert.match(system, /excluding the summaries, sources and verification notes/);
});
