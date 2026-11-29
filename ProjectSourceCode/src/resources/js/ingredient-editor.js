const ingredientEditor = document.querySelector('[data-ingredient-editor]');

if (ingredientEditor) {
  const ingredientRows = ingredientEditor.querySelector('[data-ingredient-rows]');
  const ingredientTemplate = ingredientEditor.querySelector('[data-ingredient-template]');
  const addIngredient = ingredientEditor.querySelector('[data-add-ingredient]');
  const limit = Number(ingredientEditor.dataset.ingredientLimit);

  const updateRows = () => {
    addIngredient.disabled = ingredientRows.childElementCount >= limit;
    [...ingredientRows.children].forEach((row, index) => {
      const name = `Ingredient ${index + 1}`;
      row.querySelector('[data-ingredient-legend]').textContent = name;
      const remove = row.querySelector('[data-remove-ingredient]');
      remove.hidden = false;
      remove.setAttribute('aria-label', `Remove ${name.toLowerCase()}`);
    });
  };

  const addRow = () => {
    ingredientRows.append(ingredientTemplate.content.cloneNode(true));
    updateRows();
    ingredientRows.lastElementChild.querySelector('input').focus();
  };

  addIngredient.hidden = false;
  addIngredient.addEventListener('click', addRow);
  ingredientRows.addEventListener('click', event => {
    const remove = event.target.closest('[data-remove-ingredient]');
    if (!remove) return;
    const row = remove.closest('[data-ingredient-row]');
    const nextRow = row.nextElementSibling || row.previousElementSibling;
    row.remove();
    if (!nextRow) return addRow();
    updateRows();
    nextRow.querySelector('input').focus();
  });
  updateRows();
  document.querySelector('[data-recipe-form-error]')?.focus();
}
