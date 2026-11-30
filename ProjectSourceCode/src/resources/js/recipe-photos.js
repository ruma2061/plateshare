// Remove unavailable photos, including ones added to Discover after the page loads.
function hideUnavailableRecipePhoto(image) {
  const frame = image.closest('[data-recipe-photo-link], [data-recipe-photo-container]') || image.closest('.recipe-image');
  if (frame) frame.hidden = true;
  image.closest('.recipe-card')?.classList.add('has-no-photo');
}

document.addEventListener('error', event => {
  if (event.target.matches?.('img[data-recipe-photo]')) hideUnavailableRecipePhoto(event.target);
}, true);
document.querySelectorAll('img[data-recipe-photo]').forEach(image => {
  if (image.complete && !image.naturalWidth) hideUnavailableRecipePhoto(image);
});
