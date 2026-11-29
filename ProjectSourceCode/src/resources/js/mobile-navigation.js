(() => {
  const navigation = document.querySelector('.mobile-navigation');
  if (!navigation) return;

  document.addEventListener('focusin', ({ target }) => {
    if (!target.closest('#main-content') || !target.matches(':focus-visible')) return;

    window.requestAnimationFrame(() => {
      if (document.activeElement !== target || !navigation.getClientRects().length) return;
      if (target.getBoundingClientRect().bottom <= navigation.getBoundingClientRect().top) return;

      // Native tabbing may leave a control inside the viewport but behind the fixed bar.
      target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    });
  });
})();
