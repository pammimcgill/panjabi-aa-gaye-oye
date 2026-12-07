import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const pages = {
  'index.html': 'https://panjabiaagayeoye.com/',
  'news.html': 'https://panjabiaagayeoye.com/news',
  'weekend.html': 'https://panjabiaagayeoye.com/weekend',
  'archive.html': 'https://panjabiaagayeoye.com/archive',
  'kids/index.html': 'https://panjabiaagayeoye.com/kids/index.html',
  'about-crawlers.html': 'https://panjabiaagayeoye.com/about-crawlers',
  'history.html': 'https://panjabiaagayeoye.com/history',
  'history-kids.html': 'https://panjabiaagayeoye.com/history/kids'
};

test('indexable static pages declare their preferred canonical URLs', async () => {
  for (const [file, canonical] of Object.entries(pages)) {
    const html = await readFile(new URL('../public/' + file, import.meta.url), 'utf8');
    assert.ok(html.includes('<link rel="canonical" href="' + canonical + '">'), file + ' canonical');
  }
});
