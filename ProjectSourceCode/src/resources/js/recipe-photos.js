// Hide unavailable recipe photos (never substitute a reused stock image) and
// swap broken profile avatars to their initial/silhouette placeholder.
function hideUnavailableRecipePhoto(image) {
  const frame = image.closest('[data-recipe-photo-link], [data-recipe-photo-container]') || image.closest('.recipe-image');
  if (frame) frame.hidden = true;
  image.closest('.recipe-card')?.classList.add('has-no-photo');
}

function hideUnavailableAvatarPhoto(image) {
  image.hidden = true;
  const fallback = image.nextElementSibling?.matches?.('[data-avatar-fallback]')
    ? image.nextElementSibling
    : image.parentElement?.querySelector?.('[data-avatar-fallback]');
  if (fallback) fallback.hidden = false;
}

document.addEventListener('error', event => {
  if (event.target.matches?.('img[data-recipe-photo]')) hideUnavailableRecipePhoto(event.target);
  else if (event.target.matches?.('img[data-avatar-photo]')) hideUnavailableAvatarPhoto(event.target);
}, true);
document.querySelectorAll('img[data-recipe-photo]').forEach(image => {
  if (image.complete && !image.naturalWidth) hideUnavailableRecipePhoto(image);
});
document.querySelectorAll('img[data-avatar-photo]').forEach(image => {
  if (image.complete && !image.naturalWidth) hideUnavailableAvatarPhoto(image);
});
