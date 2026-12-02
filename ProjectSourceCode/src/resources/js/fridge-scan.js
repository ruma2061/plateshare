// "Scan my fridge" on the pantry page. Progressive enhancement only: without this script the
// scan form still posts normally and the results are a plain GET form to the pantry search.
(() => {
  const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
  const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

  const scanForm = document.querySelector('[data-fridge-scan]');
  if (scanForm) {
    const input = scanForm.querySelector('[data-scan-input]');
    const preview = scanForm.querySelector('[data-scan-preview]');
    const status = scanForm.querySelector('[data-scan-status]');
    const button = scanForm.querySelector('[data-scan-submit]');
    const idleLabel = button.textContent;
    let previewUrl;

    const say = (text, isError = false) => {
      status.textContent = text;
      status.classList.toggle('text-danger', isError);
    };
    const clearPreview = () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = undefined;
      preview.hidden = true;
      preview.removeAttribute('src');
    };
    const problemWith = file => {
      if (!PHOTO_TYPES.includes(file.type)) return 'Choose a JPG, PNG, or WebP photo.';
      if (!file.size || file.size > MAX_PHOTO_BYTES) return 'Choose a photo up to 5 MB.';
      return '';
    };
    const resetButton = () => {
      button.disabled = false;
      button.textContent = idleLabel;
      scanForm.removeAttribute('aria-busy');
    };

    input.addEventListener('change', () => {
      clearPreview();
      const file = input.files?.[0];
      if (!file) return say('');
      const problem = problemWith(file);
      if (problem) {
        input.value = '';
        return say(problem, true);
      }
      previewUrl = URL.createObjectURL(file);
      preview.src = previewUrl;
      preview.hidden = false;
      return say(`${file.name} is ready to scan.`);
    });
    // A photo the browser cannot display can still be scanned; just drop the preview.
    preview.addEventListener('error', clearPreview);

    scanForm.addEventListener('submit', event => {
      if (button.disabled) {
        event.preventDefault(); // Already scanning: ignore double submits.
        return;
      }
      if (!input.files?.length) {
        event.preventDefault();
        say('Choose a photo of your fridge to scan.', true);
        input.focus();
        return;
      }
      button.disabled = true;
      button.textContent = 'Scanning…';
      scanForm.setAttribute('aria-busy', 'true');
      say('Scanning your photo. This can take a few seconds…');
    });
    // Coming back with the back button restores the page from cache: make the form usable again.
    window.addEventListener('pageshow', resetButton);
    window.addEventListener('pagehide', () => { if (previewUrl) URL.revokeObjectURL(previewUrl); });
  }

  const pickForm = document.querySelector('[data-scan-pick]');
  if (pickForm) {
    const max = Number(pickForm.dataset.max) || 8;
    const boxes = [...pickForm.querySelectorAll('[data-scan-ingredient]')];
    const status = pickForm.querySelector('[data-scan-pick-status]');
    const checkedCount = () => boxes.filter(box => box.checked).length;

    // At the limit, the unchecked ingredients are disabled until one is unchecked.
    const sync = () => {
      const count = checkedCount();
      for (const box of boxes) box.disabled = !box.checked && count >= max;
      status.classList.remove('text-danger');
      status.textContent = count >= max
        ? `${max} of ${max} picked, the most we can search at once. Uncheck one to swap it.`
        : `${count} of ${max} picked.`;
    };
    for (const box of boxes) box.addEventListener('change', sync);
    sync();

    pickForm.addEventListener('submit', event => {
      if (checkedCount()) return;
      event.preventDefault();
      status.classList.add('text-danger');
      status.textContent = 'Check at least one ingredient to find recipes.';
      boxes[0]?.focus();
    });
  }

  // After a scan, move focus to the results so keyboard and screen-reader users land there.
  document.querySelector('[data-scan-results-title]')?.focus();
})();
