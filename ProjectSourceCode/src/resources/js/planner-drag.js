(() => {
  const grid = document.querySelector('.planner-grid');
  const form = document.querySelector('#planner-drop');
  let source;
  let destination;

  function highlight(slot) {
    if (slot === destination) return;
    destination?.classList.remove('planner-drop-active');
    destination = slot;
    destination?.classList.add('planner-drop-active');
  }

  function finishDrag() {
    highlight(null);
    source?.classList.remove('planner-drag-source');
    source = null;
    grid.classList.remove('planner-dragging');
  }

  grid.addEventListener('dragstart', event => {
    const block = event.target.closest('[draggable="true"][data-meal]');
    if (!block || event.target.closest('details')) {
      event.preventDefault();
      return;
    }
    source = block;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('application/x-plateshare-meal', block.dataset.meal);
    grid.classList.add('planner-dragging');
    block.classList.add('planner-drag-source');
  });

  grid.addEventListener('dragover', event => {
    if (!source) return;
    const slot = event.target.closest('[data-slot]');
    highlight(slot === source ? null : slot);
    if (!destination) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  });

  grid.addEventListener('dragleave', event => {
    if (!grid.contains(event.relatedTarget)) highlight(null);
  });

  grid.addEventListener('drop', event => {
    if (!source) return;
    event.preventDefault();
    const slot = event.target.closest('[data-slot]');
    if (slot && slot !== source) {
      form.elements.meal.value = source.dataset.meal;
      form.elements.slot.value = slot.dataset.slot;
      form.elements.date.value = slot.closest('[data-date]').dataset.date;
      form.requestSubmit();
    }
    finishDrag();
  });
  grid.addEventListener('dragend', finishDrag);
  window.addEventListener('pageshow', finishDrag);
})();
