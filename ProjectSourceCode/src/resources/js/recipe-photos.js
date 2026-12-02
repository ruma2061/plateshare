// Swap unavailable external recipe photos to their matching local dish photo,
// and hide only if no fallback photo can load. Also swap broken avatars to placeholders.
function handleUnavailableRecipePhoto(image) {
  const fallback = image.getAttribute?.('data-fallback-src');
  const currentSrc = image.getAttribute?.('src') || image.src || '';
  if (fallback && !image.hasAttribute?.('data-fallback-applied') && currentSrc !== fallback) {
    image.setAttribute?.('data-fallback-applied', '1');
    image.src = fallback;
    if (image.getAttribute?.('alt')) image.setAttribute?.('alt', 'Illustrative food photo');
    const credit = image.closest?.('[data-recipe-photo-container]')?.querySelector?.('.photo-credit');
    if (credit) credit.textContent = 'Illustrative photo';
    return;
  }
  const frame = image.closest('[data-recipe-photo-link], [data-recipe-photo-container]') || image.closest('.recipe-image');
  if (frame) frame.hidden = true;
  image.closest('.recipe-card')?.classList.add('has-no-photo');
}

function hideUnavailableAvatarPhoto(image) {
  image.hidden = true;
  const fallback = image.nextElementSibling?.matches?.('[data-avatar-fallback]')
    ? image.nextElementSibling
    : image.parentElement?.querySelector?.('[data-avatar-fallback], [data-photo-placeholder]');
  if (fallback) fallback.hidden = false;
}

document.addEventListener('error', event => {
  if (event.target.matches?.('img[data-recipe-photo]')) handleUnavailableRecipePhoto(event.target);
  else if (event.target.matches?.('img[data-avatar-photo]')) hideUnavailableAvatarPhoto(event.target);
}, true);
document.querySelectorAll('img[data-recipe-photo]').forEach(image => {
  if (image.complete && !image.naturalWidth) handleUnavailableRecipePhoto(image);
});
document.querySelectorAll('img[data-avatar-photo]').forEach(image => {
  if (image.complete && !image.naturalWidth) hideUnavailableAvatarPhoto(image);
});
