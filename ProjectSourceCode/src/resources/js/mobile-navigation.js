(() => {
  const navigation = document.querySelector('.mobile-navigation');
  if (!navigation) return;

  document.addEventListener('focusin', ({ target }) => {
    if (!target.closest?.('#main-content') || !target.matches?.(':focus-visible')) return;

    window.requestAnimationFrame(() => {
      if (document.activeElement !== target || !navigation.getClientRects().length) return;
      const navRect = navigation.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const isTallContainer = target.matches('section, article, #main-content') || targetRect.height > navRect.top * 0.6;

      if (isTallContainer) {
        const scrollTarget = target.matches('section, article, #main-content')
          ? target.querySelector('h1, h2, h3, h4, h5, h6') || target
          : target;
        const anchorRect = scrollTarget.getBoundingClientRect();
        if (anchorRect.top >= 0 && anchorRect.bottom <= navRect.top) return;
        scrollTarget.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' });
        return;
      }

      if (targetRect.bottom <= navRect.top && targetRect.top >= 0) return;

      // Native tabbing may leave a control inside the viewport but behind the fixed bar.
      target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    });
  });
})();
