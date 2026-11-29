// Handle photos already rendered and photos added by Discover.
function useRecipePhotoFallback(image) {
  const fallback = image.dataset.fallbackSrc;
  if (!fallback || image.getAttribute('src') === fallback) return;
  image.src = fallback;
  image.alt = image.dataset.fallbackAlt;
  const caption = image.closest('.recipe-image')?.querySelector('.recipe-image-caption');
  if (caption) caption.hidden = false;
}

document.addEventListener('error', event => {
  if (event.target.matches?.('img[data-recipe-photo]')) useRecipePhotoFallback(event.target);
}, true);
document.querySelectorAll('img[data-recipe-photo]').forEach(image => {
  if (image.complete && !image.naturalWidth) useRecipePhotoFallback(image);
});
