(() => {
  const feed = document.querySelector('[data-feed-list]');
  if (!feed) return;
  const status = document.querySelector('[data-feed-status]');
  let loading = false;

  async function request(url, options = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(url, {
        ...options, mode: 'same-origin', redirect: 'error', cache: 'no-store', signal: controller.signal,
      });
      if (response.status === 401 || response.status === 403) throw new Error('Refresh to sign in again.');
      if (response.status === 404) throw new Error('This recipe is no longer available.');
      if (!response.ok) throw new Error('Something went wrong. Try again.');
      return options.method === 'POST' ? await response.json() : await response.text();
    } catch (error) {
      if (error.name === 'AbortError' || error instanceof TypeError) {
        throw new Error('Could not connect. Try again.');
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  const observer = 'IntersectionObserver' in window
    ? new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) void loadMore();
    }, { rootMargin: '320px 0px' }) : null;

  function watchNext() {
    const next = feed.querySelector('[data-feed-next]');
    if (next) observer?.observe(next);
  }

  async function loadMore() {
    const next = feed.querySelector('[data-feed-next]');
    if (!next || loading) return;
    const pagination = next.closest('[data-feed-pagination]');
    const errorMessage = pagination.querySelector('[data-feed-error]');
    loading = true;
    observer?.disconnect();
    errorMessage.hidden = true;
    next.textContent = 'Loading more recipes…';
    try {
      const url = new URL(next.href);
      url.pathname = '/discover/feed';
      const template = document.createElement('template');
      template.innerHTML = await request(url);
      const batch = template.content.querySelector('[data-feed-batch]');
      if (!batch) throw new Error('Could not load recipes. Try again.');
      const count = batch.querySelectorAll('[data-feed-id]').length;
      const firstRecipe = batch.querySelector('[data-feed-id]');
      const hadFocus = document.activeElement === next;
      pagination.replaceWith(...batch.children);
      if (hadFocus) (firstRecipe || feed.querySelector('article:last-of-type'))?.focus();
      status.textContent = count ? `${count} more recipes loaded.` : 'No more recipes.';
      watchNext();
    } catch (error) {
      next.textContent = 'Load more recipes';
      errorMessage.hidden = false;
      errorMessage.textContent = error.message;
    } finally {
      loading = false;
    }
  }

  feed.addEventListener('click', event => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (event.target.closest('[data-feed-next]')) {
      event.preventDefault();
      void loadMore();
      return;
    }
    const link = event.target.closest('[data-feed-recipe-link]');
    if (link) {
      // Pin the current batch and card to this history entry so Back can re-render it.
      const card = event.target.closest('[data-feed-return]');
      const focus = event.detail === 0 ? Array.from(card.querySelectorAll('[data-feed-recipe-link]')).indexOf(link) : null;
      history.replaceState({ ...history.state, feedReturn: { focus } }, '', card.dataset.feedReturn);
    }
  });

  window.addEventListener('pageshow', event => {
    // Recheck visibility after returning from a recipe, including when the page was cached.
    const previousCard = history.state?.feedReturn;
    if (!previousCard) return;
    if (event.persisted) return window.location.reload();
    if (Number.isInteger(previousCard.focus)) {
      const card = document.getElementById(window.location.hash.slice(1));
      const link = card?.querySelectorAll('[data-feed-recipe-link]')[previousCard.focus];
      link?.focus({ preventScroll: true });
    }
    const nextState = { ...history.state };
    delete nextState.feedReturn;
    history.replaceState(Object.keys(nextState).length ? nextState : null, '', window.location.href);
  });

  feed.addEventListener('submit', async event => {
    const form = event.target.closest('[data-feed-save]');
    if (!form) return;
    event.preventDefault();
    const button = form.querySelector('button');
    if (button.hasAttribute('aria-disabled')) return;
    const message = form.closest('article').querySelector('[data-feed-save-status]');
    button.setAttribute('aria-disabled', 'true');
    message.textContent = '';
    try {
      const { isSaved } = await request(form.action, {
        method: 'POST',
        headers: { Accept: 'application/json' },
        body: new URLSearchParams(new FormData(form)),
      });
      form.action = form.action.replace(/\/(?:un)?save$/, isSaved ? '/unsave' : '/save');
      button.classList.toggle('btn-success', !isSaved);
      button.classList.toggle('btn-outline-success', isSaved);
      button.querySelector('[data-save-label]').textContent = isSaved ? 'Saved · Remove' : 'Save recipe';
      button.setAttribute('aria-label', isSaved ? `Saved · Remove ${form.dataset.title}` : `Save recipe: ${form.dataset.title}`);
      message.textContent = isSaved ? 'Added to My Recipes.' : 'Removed from My Recipes.';
      if (isSaved && typeof CustomEvent === 'function') {
        form.dispatchEvent(new CustomEvent('plateshare:recipe-saved', { bubbles: true, detail: { button } }));
      }
    } catch (error) {
      message.textContent = error.message;
    } finally {
      button.removeAttribute('aria-disabled');
    }
  });

  watchNext();
})();
