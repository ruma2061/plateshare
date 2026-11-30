// Recover broken photos with the bundled category photo, without inline handlers.
// Listens on the document so photos added to Discover after the page loads are covered too.
function useFallbackPhoto(image) {
  const fallback = image.dataset.fallbackSrc;
  if (!fallback || image.getAttribute('src') === fallback) return;
  image.src = fallback;
  image.alt = image.dataset.fallbackAlt;
  const caption = image.closest('.recipe-image')?.querySelector('.recipe-image-caption');
  if (caption) {
    if (caption.dataset.fallbackCaption) {
      caption.textContent = caption.dataset.fallbackCaption;
      // A failed Unsplash photo also drops its credit line on the recipe page.
      if (image.closest('.recipe-hero')) document.querySelectorAll('[data-photo-credit]').forEach(credit => { credit.hidden = true; });
    }
    caption.hidden = false;
  }
}

document.addEventListener('error', event => {
  if (event.target.matches?.('img[data-recipe-photo]')) useFallbackPhoto(event.target);
}, true);
// A cached or bad image may already have failed before this deferred script runs.
document.querySelectorAll('img[data-recipe-photo]').forEach(image => {
  if (image.complete && image.naturalWidth === 0) useFallbackPhoto(image);
});
