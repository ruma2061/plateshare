// Refresh on history navigation as another page may have edited the cart.
window.addEventListener('pageshow', async () => {
  const badge = document.querySelector('[data-cart-count]');
  if (!badge) return;
  try {
    const response = await fetch('/cart/count', { headers: { Accept: 'application/json' } });
    if (response.ok) badge.textContent = (await response.json()).count;
  } catch { /* Keep the cart link available when the count cannot be refreshed. */ }
});
