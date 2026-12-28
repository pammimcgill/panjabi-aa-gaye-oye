// Adult history imagery comes only from the explicitly credited archival field.
// Do not silently substitute a generic/illustrated cover or crop away context.
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const safeHttps = value => /^https:\/\/[^\s]+$/i.test(String(value || '')) ? String(value) : '';
export function archivedPhoto(story) {
  const p = story?.historicalImage;
  const url = safeHttps(p?.url);
  if (!story?.internal || !url || !p?.caption || !p?.credit || !safeHttps(p?.sourceUrl) || !p?.license) return null;
  return { url, caption: p.caption, credit: p.credit, sourceUrl: p.sourceUrl, license: p.license };
}
export function archivePhotoMarkup(story, { compact = false } = {}) {
  const photo = archivedPhoto(story);
  if (!photo) return '';
  return `<figure class="archive-card-photo${compact?' compact-photo':''}"><img src="${esc(photo.url)}" alt="${esc(photo.caption)}" loading="lazy" referrerpolicy="no-referrer"><figcaption>Archive: ${esc(photo.credit)}</figcaption></figure>`;
}
