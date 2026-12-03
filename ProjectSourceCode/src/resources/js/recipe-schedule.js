(() => {
  const trigger = document.querySelector('#schedule-recipe');
  const dialog = document.querySelector('#schedule-dialog');
  const content = dialog.querySelector('[data-picker-content]');
  let pending;

  async function load(event, link) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const url = new URL(link.getAttribute('href'), trigger.href);
    const slot = content.querySelector('[name="slot"]:checked')?.value;
    if (slot) url.searchParams.set('slot', slot);
    const fallback = url.href;
    url.searchParams.set('fragment', '1');
    pending?.abort();
    const controller = new AbortController();
    pending = controller;
    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok || response.redirected) throw new Error('Open full schedule page');
      const html = await response.text();
      if (controller.signal.aborted) return;
      const servings = content.querySelector('[name="servings"]')?.value;
      content.innerHTML = html;
      // Relative date links also work when opened directly or in a new tab.
      for (const dateLink of content.querySelectorAll('[data-picker-date]')) {
        dateLink.href = new URL(dateLink.getAttribute('href'), trigger.href).href;
      }
      if (servings) content.querySelector('[name="servings"]').value = servings;
      if (!dialog.open) dialog.showModal();
      content.querySelector('[aria-current="date"]')?.focus();
    } catch (error) {
      if (!controller.signal.aborted) window.location.assign(fallback);
    }
  }

  trigger.addEventListener('click', event => load(event, trigger));
  content.addEventListener('click', event => {
    const link = event.target.closest('[data-picker-date]');
    if (link) load(event, link);
  });
  dialog.querySelector('.btn-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    pending?.abort();
    content.replaceChildren();
  });
})();
