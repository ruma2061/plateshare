// PlateShare motion: scroll reveals, photo fade-ins, the save pop, counting stats,
// and a smooth theme switch. Pairs with css/motion.css. Does nothing when the
// device asks for reduced motion, and the page works the same without it.
(() => {
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const store = {
    get(key) { try { return sessionStorage.getItem(key); } catch { return null; } },
    set(key, value) { try { sessionStorage.setItem(key, value); } catch { /* storage blocked */ } },
    remove(key) { try { sessionStorage.removeItem(key); } catch { /* storage blocked */ } },
  };

  const pop = button => {
    button.classList.remove('is-just-saved');
    void button.offsetWidth;
    button.classList.add('is-just-saved');
    button.addEventListener('animationend', () => button.classList.remove('is-just-saved'), { once: true });
  };

  // Save buttons: remember non-Discover saves across reloads; Discover dispatches
  // plateshare:recipe-saved only after its fetch succeeds.
  // Runs even with reduced motion, because the pop itself is turned off in CSS.
  document.addEventListener('submit', event => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || event.defaultPrevented || form.hasAttribute('data-feed-save')) return;
    const action = form.getAttribute('action') || '';
    if (!/\/recipes\/\d+\/save$/.test(action)) return;
    store.set('ps-just-saved', action.replace(/\/save$/, '/unsave'));
  });

  document.addEventListener('plateshare:recipe-saved', event => {
    const button = event.detail?.button || event.target?.querySelector?.('button');
    if (button) pop(button);
  });

  if (reduceMotion) return;

  function init() {
    // 1. Photos: shimmer until loaded, then fade in.
    for (const img of document.querySelectorAll('.recipe-image img')) {
      if (img.complete && img.naturalWidth > 0) continue;
      const frame = img.closest('.recipe-image');
      frame.setAttribute('data-loading', '');
      const done = () => frame.removeAttribute('data-loading');
      img.addEventListener('load', done, { once: true });
      img.addEventListener('error', done, { once: true });
      setTimeout(done, 8000);
    }

    // 2. Reveal cards/rows below the fold as they scroll into view.
    // Keep recipe ingredients and directions immediately visible so long sections never stay dim.
    const targets = document.querySelectorAll([
      '.row[class*="row-cols"] > .col', '.feed-post', '.recipe-row', '.cook-card', '.person-row', '.rate-choice',
      '.recipe-empty',
    ].join(','));
    const below = [...targets].filter(el => el.getBoundingClientRect().top > window.innerHeight - 40);
    if ('IntersectionObserver' in window && below.length) {
      const observer = new IntersectionObserver(entries => {
        let order = 0;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.style.setProperty('--reveal-delay', `${Math.min(order++, 5) * 70}ms`);
          entry.target.classList.add('is-revealed');
          observer.unobserve(entry.target);
          // Once it has arrived, hand the element back to its normal hover transitions.
          setTimeout(() => { entry.target.removeAttribute('data-reveal'); entry.target.style.removeProperty('--reveal-delay'); }, 1200);
        }
      }, { rootMargin: '0px', threshold: 0.01 });
      for (const el of below) {
        el.setAttribute('data-reveal', '');
        observer.observe(el);
      }
    }

    // 3. Pop the save button that was just pressed.
    const justSaved = store.get('ps-just-saved');
    if (justSaved) {
      store.remove('ps-just-saved');
      const button = document.querySelector(`form[action="${CSS.escape(justSaved)}"] button`);
      if (button) pop(button);
    }

    // 4. Count stats up from zero the first time they appear.
    const counters = [...document.querySelectorAll('.recipe-stats strong')]
      .filter(el => /^\d{1,5}$/.test(el.textContent.trim()) && Number(el.textContent) > 0);
    const countUp = el => {
      const target = Number(el.textContent);
      const start = performance.now();
      const length = 900;
      const step = now => {
        const t = Math.min((now - start) / length, 1);
        el.textContent = String(Math.round(target * (1 - (1 - t) ** 3)));
        if (t < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    };
    if ('IntersectionObserver' in window && counters.length) {
      const counterObserver = new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          countUp(entry.target);
          counterObserver.unobserve(entry.target);
        }
      }, { threshold: 0.6 });
      counters.forEach(el => counterObserver.observe(el));
    }

    // 5. The tapped card photo grows into the recipe page's big photo.
    document.addEventListener('click', event => {
      const link = event.target.closest?.('.recipe-card-photo, .recipe-title-link, .feed-photo-link');
      const card = link?.closest('.recipe-card, .recipe-row, .feed-post');
      const image = card?.querySelector('.recipe-image');
      if (!image || image.closest('[hidden]') || document.querySelector('.recipe-hero') || event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey) return;
      document.querySelectorAll('[style*="ps-recipe-photo"]').forEach(el => { el.style.viewTransitionName = ''; });
      image.style.viewTransitionName = 'ps-recipe-photo';
    });
    // Clear the name if the visitor comes back with the back button.
    window.addEventListener('pageshow', () => {
      document.querySelectorAll('[style*="ps-recipe-photo"]').forEach(el => { el.style.viewTransitionName = ''; });
    });
  }

  // 6. Appearance picker: fade colors and spin the icon. Capture phase runs before theme.js.
  document.addEventListener('change', event => {
    if (!event.target.matches?.('#theme-preference')) return;
    const picker = event.target.closest('.theme-picker');
    const root = document.documentElement;
    root.classList.add('ps-theme-fade');
    if (picker) {
      picker.classList.remove('is-switching');
      void picker.offsetWidth;
      picker.classList.add('is-switching');
    }
    setTimeout(() => root.classList.remove('ps-theme-fade'), 450);
  }, true);

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
