const error = document.querySelector('[data-error-form]');
if (error) {
  const form = document.getElementById(error.dataset.errorForm);
  const fieldName = error.dataset.errorField;
  const fields = form && fieldName ? Array.from(form.elements).filter(field => field.name === fieldName) : [];
  const field = fields[Number(error.dataset.errorIndex || 0)];
  if (field) {
    const details = field.closest('details');
    if (details) details.open = true;
    field.setAttribute('aria-invalid', 'true');
    const message = document.createElement('span');
    message.id = error.id + '-field';
    message.className = 'form-text text-danger fw-semibold d-block';
    message.textContent = error.textContent.trim();
    field.insertAdjacentElement('afterend', message);
    const help = field.getAttribute('aria-describedby');
    field.setAttribute('aria-describedby', [help, message.id].filter(Boolean).join(' '));
  }
  const target = field || error;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'center' });
}
