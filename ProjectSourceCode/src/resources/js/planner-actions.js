(() => {
  const grid = document.querySelector('.planner-grid');
  const menu = document.querySelector('#planner-actions');
  const dialog = document.querySelector('#planner-change');
  const form = dialog.querySelector('form');
  const fields = form.elements;
  let target;

  function positionMenu(x, y) {
    menu.style.left = Math.max(0, Math.min(x, window.innerWidth - menu.offsetWidth)) + 'px';
    menu.style.top = Math.max(0, y) + 'px';
  }

  function anchorToMeal() {
    if (!target?.dataset.meal || !menu.matches(':popover-open')) return;
    const bounds = target.getBoundingClientRect();
    positionMenu(bounds.left, bounds.bottom);
  }

  window.addEventListener('scroll', anchorToMeal, true);
  window.addEventListener('resize', anchorToMeal);

  function openMenu(event) {
    const tile = event.target.closest('[data-date]');
    if (!tile) return;
    event.preventDefault();
    target = event.target.closest('[data-slot]') || tile;
    const { slot, meal, recipe } = target.dataset;
    const params = new URLSearchParams({ date: tile.dataset.date });
    if (slot) params.set('slot', slot);
    menu.querySelector('[data-add]').href = '/recipes?' + params;
    menu.querySelector('[data-add]').hidden = Boolean(meal);
    const open = menu.querySelector('[data-open]');
    open.href = '/recipes/' + recipe;
    open.hidden = !recipe;
    for (const button of menu.querySelectorAll('[data-action]')) {
      const action = button.dataset.action;
      button.hidden = action !== 'copy-week' && !(action === 'remove' ? meal : recipe);
    }
    menu.showPopover();
    if (meal) {
      const overflow = target.getBoundingClientRect().bottom + menu.offsetHeight + 8 - window.innerHeight;
      if (overflow > 0) window.scrollBy({ top: overflow, behavior: 'instant' });
      anchorToMeal();
    } else {
      const bounds = target.getBoundingClientRect();
      const x = event.clientX ?? bounds.left;
      const y = event.clientY ?? bounds.top;
      positionMenu(x, Math.min(y, window.innerHeight - menu.offsetHeight));
    }
    menu.querySelector(':is(a,button):not([hidden])').focus({ preventScroll: true });
  }

  document.addEventListener('pointerdown', event => {
    if (menu.matches(':popover-open') && !menu.contains(event.target)) menu.hidePopover();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && menu.matches(':popover-open')) {
      menu.hidePopover();
      target.focus();
    }
  });
  menu.addEventListener('focusout', event => {
    if (event.relatedTarget && !menu.contains(event.relatedTarget)) menu.hidePopover();
  });
  grid.addEventListener('contextmenu', openMenu);
  grid.addEventListener('click', event => {
    if (!event.target.closest('a,button,details,form,input,label')) openMenu(event);
  });
  grid.addEventListener('keydown', event => {
    if (event.target.matches('[data-slot], [data-date]') &&
        (['ContextMenu', 'Enter', ' '].includes(event.key) || (event.shiftKey && event.key === 'F10'))) openMenu(event);
  });

  const labels = { 'edit-servings': 'Edit servings', duplicate: 'Copy meal', move: 'Move meal', remove: 'Delete meal', 'copy-week': 'Copy this week' };
  menu.addEventListener('click', event => {
    const action = event.target.dataset.action;
    if (!action) return;
    const date = target.closest('[data-date]').dataset.date;
    const week = action === 'copy-week';
    fields.namedItem('action').value = action;
    fields.meal.value = target.dataset.meal || '';
    fields.source.value = date;
    fields.date.value = week ? '' : date;
    fields.slot.value = target.dataset.slot || 'breakfast';
    const destination = form.querySelector('[data-destination]');
    const editServings = action === 'edit-servings';
    fields.servings.disabled = !editServings;
    fields.servings.value = target.dataset.servings || '';
    form.querySelector('[data-serving-count]').hidden = !editServings;
    destination.disabled = action === 'remove' || editServings;
    destination.classList.toggle('d-none', destination.disabled);
    fields.slot.closest('label').hidden = week;
    form.querySelector('[data-description]').textContent = week
      ? 'Choose a date in the destination week. Weeks start on Monday.'
      : [target.querySelector('.recipe-title-link')?.textContent, date, target.dataset.slot].filter(Boolean).join(' · ');
    dialog.querySelector('#change-title').textContent = labels[action];
    form.querySelector('[data-submit]').textContent = editServings ? 'Save servings' : labels[action];
    menu.hidePopover();
    dialog.showModal();
    if (editServings) fields.servings.select();
  });
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => target?.focus());
})();
