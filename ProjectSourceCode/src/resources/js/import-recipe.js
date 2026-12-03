// Show that the import is working: reading a video can take up to a minute.
document.querySelector('[data-import-form]')?.addEventListener('submit', event => {
  const button = event.currentTarget.querySelector('[data-import-submit]');
  if (!button) return;
  button.disabled = true;
  button.textContent = 'Reading the video…';
});
