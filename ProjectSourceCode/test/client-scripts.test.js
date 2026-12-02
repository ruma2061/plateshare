const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const readJs = name => readFileSync(path.join(__dirname, '../src/resources/js', name), 'utf8');

function createClassList(initial = []) {
  const set = new Set(initial);
  return {
    add(...names) { names.forEach(n => set.add(n)); },
    remove(...names) { names.forEach(n => set.delete(n)); },
    toggle(name, force) {
      if (force === undefined) {
        if (set.has(name)) { set.delete(name); return false; }
        set.add(name); return true;
      }
      if (force) set.add(name);
      else set.delete(name);
      return Boolean(force);
    },
    contains(name) { return set.has(name); },
  };
}

function createEventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, fn, capture = false) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push({ fn, capture: Boolean(capture) });
    },
    dispatchEvent(event) {
      const list = [...(listeners.get(event.type) || [])];
      for (const entry of list) {
        entry.fn(event);
      }
      return !event.defaultPrevented;
    },
    listeners,
  };
}

function createElement({ tagName = 'DIV', attrs = {}, classNames = [] } = {}) {
  const target = createEventTarget();
  const attributes = new Map(Object.entries(attrs));
  const classList = createClassList(classNames);
  const el = {
    tagName: tagName.toUpperCase(),
    hidden: false,
    disabled: false,
    checked: false,
    value: attrs.value || '',
    textContent: '',
    dataset: {},
    style: { setProperty() {}, removeProperty() {} },
    classList,
    children: [],
    parentElement: null,
    nextElementSibling: null,
    previousElementSibling: null,
    get childElementCount() { return this.children.length; },
    get lastElementChild() { return this.children[this.children.length - 1] || null; },
    get src() { return attributes.get('src') || ''; },
    set src(v) { attributes.set('src', String(v)); },
    get action() { return attributes.get('action') || ''; },
    set action(v) { attributes.set('action', String(v)); },
    getAttribute(name) { return attributes.has(name) ? attributes.get(name) : null; },
    setAttribute(name, value) { attributes.set(name, String(value)); },
    removeAttribute(name) { attributes.delete(name); },
    hasAttribute(name) { return attributes.has(name); },
    addEventListener: target.addEventListener,
    dispatchEvent(event) {
      if (!event.target) event.target = el;
      const ok = target.dispatchEvent(event);
      if (event.bubbles && el.parentElement) {
        el.parentElement.dispatchEvent(event);
      }
      return ok;
    },
    closest() { return null; },
    matches() { return false; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    focus() {},
    scrollIntoView() {},
    getBoundingClientRect() { return { top: 0, bottom: 0, height: 0 }; },
    getClientRects() { return [{ width: 100, height: 50 }]; },
    offsetWidth: 1,
    remove() {
      if (!el.parentElement) return;
      const idx = el.parentElement.children.indexOf(el);
      if (idx !== -1) el.parentElement.children.splice(idx, 1);
      el.parentElement._syncSiblings?.();
      el.parentElement = null;
    },
  };
  return el;
}

class MockEvent {
  constructor(type, { bubbles = false, detail = null } = {}) {
    this.type = type;
    this.bubbles = bubbles;
    this.detail = detail;
    this.defaultPrevented = false;
    this.target = null;
  }
  preventDefault() { this.defaultPrevented = true; }
}

test('discover.js clears history.state.feedReturn after consuming it and pops save only on response.ok', async () => {
  const docTarget = createEventTarget();
  const winTarget = createEventTarget();

  class HTMLFormElement {}
  const button = createElement({ tagName: 'BUTTON', classNames: ['btn', 'btn-sm', 'btn-success'] });
  const saveLabel = createElement({ tagName: 'SPAN' });
  saveLabel.textContent = 'Save recipe';
  button.querySelector = sel => sel === '[data-save-label]' ? saveLabel : null;

  const form = Object.assign(createElement({
    tagName: 'FORM',
    attrs: { action: '/recipes/4/save', 'data-feed-save': '', 'data-title': 'Tomato Soup' },
  }), { dataset: { title: 'Tomato Soup' } });
  Object.setPrototypeOf(form, HTMLFormElement.prototype);
  form.querySelector = sel => sel === 'button' ? button : null;

  const statusMsg = createElement({ tagName: 'P' });
  const article = createElement({ tagName: 'ARTICLE', attrs: { id: 'feed-recipe-4', 'data-feed-return': '/discover#feed-recipe-4' } });
  article.dataset = { feedReturn: '/discover#feed-recipe-4' };
  article.querySelector = sel => sel === '[data-feed-save-status]' ? statusMsg : null;

  const focusCalls = [];
  const recipeLink = createElement({ tagName: 'A', attrs: { 'data-feed-recipe-link': '' } });
  recipeLink.focus = opts => focusCalls.push(opts);
  article.querySelectorAll = sel => sel === '[data-feed-recipe-link]' ? [recipeLink] : [];
  recipeLink.closest = sel => {
    if (sel === '[data-feed-recipe-link]') return recipeLink;
    if (sel === '[data-feed-return]') return article;
    return null;
  };

  form.parentElement = article;
  form.closest = sel => sel === 'article' ? article : sel === '[data-feed-save]' ? form : null;
  button.parentElement = form;

  const feed = createElement({ tagName: 'DIV', attrs: { 'data-feed-list': '' } });
  feed.querySelector = () => null;
  article.parentElement = feed;

  const document = {
    readyState: 'complete',
    addEventListener: docTarget.addEventListener,
    dispatchEvent: docTarget.dispatchEvent,
    querySelector: sel => sel === '[data-feed-list]' ? feed : sel === '[data-feed-status]' ? createElement() : null,
    querySelectorAll: () => [],
    getElementById: id => id === 'feed-recipe-4' ? article : null,
    documentElement: createElement(),
  };
  feed.parentElement = document;

  const replaceStateCalls = [];
  let reloadCalls = 0;
  const history = {
    state: { keep: 'yes' },
    replaceState(state, title, url) {
      history.state = state;
      replaceStateCalls.push({ state, url });
    },
  };
  const window = {
    location: { href: 'http://plateshare.local/discover#feed-recipe-4', hash: '#feed-recipe-4', reload() { reloadCalls += 1; } },
    history,
    matchMedia: () => ({ matches: false }),
    addEventListener: winTarget.addEventListener,
    dispatchEvent: winTarget.dispatchEvent,
    requestAnimationFrame: fn => fn(),
  };

  let nextFetchResponse = { ok: false, status: 500, json: async () => ({}) };
  const context = {
    window, document, history, CustomEvent: MockEvent, HTMLFormElement,
    FormData: class { constructor() {} },
    URLSearchParams: globalThis.URLSearchParams,
    URL: globalThis.URL,
    AbortController: globalThis.AbortController,
    CSS: { escape: s => s },
    setTimeout, clearTimeout,
    fetch: async () => nextFetchResponse,
  };

  vm.runInNewContext(readJs('motion.js'), context);
  vm.runInNewContext(readJs('discover.js'), context);

  // 1. Failing fetch must NOT add is-just-saved animation class.
  const failEvent = new MockEvent('submit', { bubbles: true });
  failEvent.target = form;
  form.dispatchEvent(failEvent);
  await new Promise(r => setImmediate(r));
  assert.equal(failEvent.defaultPrevented, true);
  assert.equal(button.classList.contains('is-just-saved'), false);
  assert.equal(statusMsg.textContent, 'Something went wrong. Try again.');

  // 2. Successful save updates WCAG Label-in-Name aria-label and adds is-just-saved.
  nextFetchResponse = { ok: true, status: 200, json: async () => ({ isSaved: true }) };
  const okEvent = new MockEvent('submit', { bubbles: true });
  okEvent.target = form;
  form.dispatchEvent(okEvent);
  await new Promise(r => setImmediate(r));
  assert.equal(form.action, '/recipes/4/unsave');
  assert.equal(saveLabel.textContent, 'Saved · Remove');
  assert.equal(button.getAttribute('aria-label'), 'Saved · Remove Tomato Soup');
  assert.equal(button.classList.contains('is-just-saved'), true);

  // 3. Unsave does NOT trigger save-pop and resets aria-label consistently.
  button.dispatchEvent(new MockEvent('animationend'));
  assert.equal(button.classList.contains('is-just-saved'), false);
  nextFetchResponse = { ok: true, status: 200, json: async () => ({ isSaved: false }) };
  const unsaveEvent = new MockEvent('submit', { bubbles: true });
  unsaveEvent.target = form;
  form.dispatchEvent(unsaveEvent);
  await new Promise(r => setImmediate(r));
  assert.equal(saveLabel.textContent, 'Save recipe');
  assert.equal(button.getAttribute('aria-label'), 'Save recipe: Tomato Soup');
  assert.equal(button.classList.contains('is-just-saved'), false);

  // 4. feedReturn is recorded on keyboard click, forces reload when persisted, then focuses & clears state.
  const clickEvent = new MockEvent('click', { bubbles: true });
  clickEvent.target = recipeLink;
  clickEvent.button = 0;
  clickEvent.detail = 0;
  feed.dispatchEvent(clickEvent);
  assert.equal(history.state.feedReturn.focus, 0);
  assert.equal(history.state.keep, 'yes');

  winTarget.dispatchEvent(Object.assign(new MockEvent('pageshow'), { persisted: true }));
  assert.equal(reloadCalls, 1);
  assert.equal(history.state.feedReturn.focus, 0);

  winTarget.dispatchEvent(Object.assign(new MockEvent('pageshow'), { persisted: false }));
  assert.equal(focusCalls.length, 1);
  assert.equal(focusCalls[0].preventScroll, true);
  assert.equal(history.state.feedReturn, undefined);
  assert.equal(history.state.keep, 'yes');

  // Subsequent reload/pageshow must NOT re-focus old link.
  winTarget.dispatchEvent(Object.assign(new MockEvent('pageshow'), { persisted: false }));
  assert.equal(focusCalls.length, 1);
});

test('profile-photo.js syncs #avatar_url previews, handles null remove_photo, and updates #photo-status on error', () => {
  const docTarget = createEventTarget();
  const winTarget = createEventTarget();

  const preview = createElement({ tagName: 'IMG' });
  preview.hidden = true;
  const placeholder = createElement({ tagName: 'SPAN' });
  placeholder.hidden = false;
  const status = createElement({ tagName: 'P' });
  const input = createElement({ tagName: 'INPUT' });
  input.files = [];
  const dropzone = createElement({ tagName: 'DIV' });
  const urlInput = createElement({ tagName: 'INPUT', attrs: { id: 'avatar_url' } });
  const submitBtn = createElement({ tagName: 'BUTTON', attrs: { type: 'submit' } });

  const photo = createElement({ tagName: 'FIELDSET' });
  photo.querySelector = sel => ({
    '[data-photo-input]': input,
    '[data-photo-dropzone]': dropzone,
    '[data-photo-preview]': preview,
    '[data-photo-placeholder]': placeholder,
    '[data-photo-status]': status,
    '[data-photo-remove]': null,
  }[sel] || null);

  const form = createElement({ tagName: 'FORM' });
  form.querySelector = sel => sel === '#avatar_url' ? urlInput : sel === 'button[type="submit"]' ? submitBtn : null;
  photo.closest = sel => sel === 'form' ? form : null;

  const document = {
    querySelector: sel => sel === '[data-profile-photo]' ? photo : null,
    getElementById: id => id === 'avatar_url' ? urlInput : null,
    addEventListener: docTarget.addEventListener,
  };
  const window = { addEventListener: winTarget.addEventListener };

  vm.runInNewContext(readJs('profile-photo.js'), {
    window, document, URL: globalThis.URL,
  });

  // Valid HTTPS URL updates preview and status.
  urlInput.value = 'https://example.com/cook.jpg';
  urlInput.dispatchEvent(new MockEvent('input'));
  assert.equal(preview.hidden, false);
  assert.equal(placeholder.hidden, true);
  assert.equal(preview.src, 'https://example.com/cook.jpg');
  assert.equal(status.classList.contains('text-danger'), false);
  assert.match(status.textContent, /Photo URL preview ready/);

  // Preview image load failure shows fallback AND updates #photo-status with error.
  preview.dispatchEvent(new MockEvent('error'));
  assert.equal(preview.hidden, true);
  assert.equal(placeholder.hidden, false);
  assert.equal(status.classList.contains('text-danger'), true);
  assert.match(status.textContent, /could not be loaded/i);

  // Invalid non-HTTPS URL clears preview and flags text-danger.
  urlInput.value = 'http://insecure.example/a.jpg';
  urlInput.dispatchEvent(new MockEvent('input'));
  assert.equal(preview.hidden, true);
  assert.equal(placeholder.hidden, false);
  assert.equal(preview.getAttribute('src'), null);
  assert.equal(status.classList.contains('text-danger'), true);
  assert.match(status.textContent, /valid HTTPS/i);

  // Clearing URL restores clean status.
  urlInput.value = '';
  urlInput.dispatchEvent(new MockEvent('input'));
  assert.equal(preview.hidden, true);
  assert.equal(status.classList.contains('text-danger'), false);
});

test('recipe-photos.js hides broken avatar photos and reveals fallback placeholders', () => {
  const docTarget = createEventTarget();
  const brokenOnLoad = createElement({ tagName: 'IMG', attrs: { 'data-avatar-photo': '' } });
  brokenOnLoad.complete = true;
  brokenOnLoad.naturalWidth = 0;
  const fallbackOnLoad = createElement({ tagName: 'SPAN', attrs: { 'data-avatar-fallback': '' } });
  fallbackOnLoad.hidden = true;
  fallbackOnLoad.matches = sel => sel === '[data-avatar-fallback]';
  brokenOnLoad.nextElementSibling = fallbackOnLoad;

  const lazyAvatar = createElement({ tagName: 'IMG', attrs: { 'data-avatar-photo': '' } });
  lazyAvatar.complete = false;
  lazyAvatar.naturalWidth = 0;
  lazyAvatar.matches = sel => sel === 'img[data-avatar-photo]';
  const lazyFallback = createElement({ tagName: 'SPAN', attrs: { 'data-avatar-fallback': '' } });
  lazyFallback.hidden = true;
  lazyFallback.matches = sel => sel === '[data-avatar-fallback]';
  lazyAvatar.nextElementSibling = lazyFallback;

  const document = {
    addEventListener: docTarget.addEventListener,
    querySelectorAll: sel => sel === 'img[data-avatar-photo]' ? [brokenOnLoad, lazyAvatar] : [],
  };

  vm.runInNewContext(readJs('recipe-photos.js'), { document });

  assert.equal(brokenOnLoad.hidden, true);
  assert.equal(fallbackOnLoad.hidden, false);
  assert.equal(lazyAvatar.hidden, false);
  assert.equal(lazyFallback.hidden, true);

  const errEvent = new MockEvent('error');
  errEvent.target = lazyAvatar;
  docTarget.dispatchEvent(errEvent);
  assert.equal(lazyAvatar.hidden, true);
  assert.equal(lazyFallback.hidden, false);
});

test('recipe-photos.js swaps broken external recipe photos to data-fallback-src before hiding', () => {
  const docTarget = createEventTarget();
  const card = createElement({ tagName: 'ARTICLE', classNames: ['recipe-card'] });
  const credit = createElement({ tagName: 'FIGCAPTION', classNames: ['photo-credit'] });
  credit.textContent = 'Recipe photo source';
  const frame = createElement({ tagName: 'A', attrs: { 'data-recipe-photo-link': '' } });
  frame.querySelector = sel => sel === '.photo-credit' ? credit : null;
  const photo = createElement({
    tagName: 'IMG',
    attrs: {
      src: 'https://broken.example/dish.jpg',
      alt: 'Lemon Tart',
      'data-recipe-photo': '',
      'data-fallback-src': '/resources/images/recipes/pie.jpg',
    },
  });
  photo.complete = false;
  photo.naturalWidth = 0;
  photo.matches = sel => sel === 'img[data-recipe-photo]';
  photo.closest = sel => (sel.includes('data-recipe-photo-link') || sel.includes('data-recipe-photo-container'))
    ? frame
    : sel === '.recipe-card' ? card : null;

  const document = {
    addEventListener: docTarget.addEventListener,
    querySelectorAll: () => [],
  };

  vm.runInNewContext(readJs('recipe-photos.js'), { document });

  // First failure swaps to local dish fallback without hiding the frame.
  const firstErr = new MockEvent('error');
  firstErr.target = photo;
  docTarget.dispatchEvent(firstErr);
  assert.equal(photo.src, '/resources/images/recipes/pie.jpg');
  assert.equal(photo.getAttribute('alt'), 'Illustrative food photo');
  assert.equal(credit.textContent, 'Illustrative photo');
  assert.equal(frame.hidden, false);
  assert.equal(card.classList.contains('has-no-photo'), false);

  // If the fallback itself fails, then hide the frame and mark card has-no-photo.
  const secondErr = new MockEvent('error');
  secondErr.target = photo;
  docTarget.dispatchEvent(secondErr);
  assert.equal(frame.hidden, true);
  assert.equal(card.classList.contains('has-no-photo'), true);
});

test('ingredient-editor.js adds and removes ingredient rows up to the limit', () => {
  const focusOrder = [];
  function makeRow() {
    const row = createElement({ tagName: 'FIELDSET', attrs: { 'data-ingredient-row': '' } });
    const legend = createElement({ tagName: 'LEGEND' });
    const nameInput = createElement({ tagName: 'INPUT' });
    nameInput.focus = () => focusOrder.push(row);
    const removeBtn = createElement({ tagName: 'BUTTON', attrs: { 'data-remove-ingredient': '' } });
    removeBtn.hidden = true;
    removeBtn.closest = sel => sel === '[data-remove-ingredient]' ? removeBtn : sel === '[data-ingredient-row]' ? row : null;
    row.querySelector = sel => ({
      '[data-ingredient-legend]': legend,
      '[data-remove-ingredient]': removeBtn,
      input: nameInput,
    }[sel] || null);
    row._legend = legend;
    row._removeBtn = removeBtn;
    return row;
  }

  const rows = createElement({ tagName: 'DIV' });
  rows._syncSiblings = () => {
    rows.children.forEach((child, idx) => {
      child.previousElementSibling = rows.children[idx - 1] || null;
      child.nextElementSibling = rows.children[idx + 1] || null;
    });
  };
  rows.append = node => {
    node.parentElement = rows;
    rows.children.push(node);
    rows._syncSiblings();
  };
  const firstRow = makeRow();
  rows.append(firstRow);

  const template = { content: { cloneNode: () => makeRow() } };
  const addBtn = createElement({ tagName: 'BUTTON' });
  addBtn.hidden = true;

  const editor = createElement({ tagName: 'SECTION' });
  editor.dataset = { ingredientLimit: '3' };
  editor.querySelector = sel => ({
    '[data-ingredient-rows]': rows,
    '[data-ingredient-template]': template,
    '[data-add-ingredient]': addBtn,
  }[sel] || null);

  const document = {
    querySelector: sel => sel === '[data-ingredient-editor]' ? editor : null,
    getElementById: () => null,
  };

  vm.runInNewContext(readJs('ingredient-editor.js'), { document });

  assert.equal(addBtn.hidden, false);
  assert.equal(addBtn.disabled, false);
  assert.equal(firstRow._legend.textContent, 'Ingredient 1');

  // Add up to limit = 3
  addBtn.dispatchEvent(new MockEvent('click'));
  assert.equal(rows.childElementCount, 2);
  assert.equal(addBtn.disabled, false);

  addBtn.dispatchEvent(new MockEvent('click'));
  assert.equal(rows.childElementCount, 3);
  assert.equal(addBtn.disabled, true);
  assert.equal(rows.children[2]._legend.textContent, 'Ingredient 3');
  assert.equal(rows.children[2]._removeBtn.getAttribute('aria-label'), 'Remove ingredient 3');

  // Remove middle row -> limit re-enables and rows renumber
  const middleRemove = new MockEvent('click', { bubbles: true });
  middleRemove.target = rows.children[1]._removeBtn;
  rows.dispatchEvent(middleRemove);
  assert.equal(rows.childElementCount, 2);
  assert.equal(addBtn.disabled, false);
  assert.equal(rows.children[1]._legend.textContent, 'Ingredient 2');

  // Removing last remaining row replaces with 1 fresh row
  const removeSecond = new MockEvent('click', { bubbles: true });
  removeSecond.target = rows.children[1]._removeBtn;
  rows.dispatchEvent(removeSecond);
  assert.equal(rows.childElementCount, 1);

  const removeLast = new MockEvent('click', { bubbles: true });
  removeLast.target = rows.children[0]._removeBtn;
  rows.dispatchEvent(removeLast);
  assert.equal(rows.childElementCount, 1);
  assert.equal(rows.children[0]._legend.textContent, 'Ingredient 1');
});

test('mobile-navigation.js avoids block:center overshoot on tall section/article targets', () => {
  const docTarget = createEventTarget();
  const navigation = createElement({ tagName: 'NAV', classNames: ['mobile-navigation'] });
  navigation.getBoundingClientRect = () => ({ top: 700, bottom: 760, height: 60 });

  const scrollCalls = [];

  // 1. Tall section whose heading is ALREADY visible above mobile-navigation: no scroll!
  const visibleHeading = createElement({ tagName: 'H2' });
  visibleHeading.getBoundingClientRect = () => ({ top: 80, bottom: 112, height: 32 });
  visibleHeading.scrollIntoView = opts => scrollCalls.push({ el: 'visibleHeading', opts });

  const tallVisibleSection = createElement({ tagName: 'SECTION' });
  tallVisibleSection.getBoundingClientRect = () => ({ top: 60, bottom: 900, height: 840 });
  tallVisibleSection.closest = sel => sel === '#main-content' ? true : null;
  tallVisibleSection.matches = sel => sel === ':focus-visible' || sel === 'section, article, #main-content';
  tallVisibleSection.querySelector = () => visibleHeading;
  tallVisibleSection.scrollIntoView = opts => scrollCalls.push({ el: 'tallVisibleSection', opts });

  // 2. Tall section whose heading is below the mobile bar: scroll heading with block: 'start'.
  const hiddenHeading = createElement({ tagName: 'H2' });
  hiddenHeading.getBoundingClientRect = () => ({ top: 730, bottom: 762, height: 32 });
  hiddenHeading.scrollIntoView = opts => scrollCalls.push({ el: 'hiddenHeading', opts });

  const tallHiddenArticle = createElement({ tagName: 'ARTICLE' });
  tallHiddenArticle.getBoundingClientRect = () => ({ top: 710, bottom: 1400, height: 690 });
  tallHiddenArticle.closest = sel => sel === '#main-content' ? true : null;
  tallHiddenArticle.matches = sel => sel === ':focus-visible' || sel === 'section, article, #main-content';
  tallHiddenArticle.querySelector = () => hiddenHeading;

  // 3. Regular small button covered by the mobile bar: scroll with block: 'center'.
  const smallButton = createElement({ tagName: 'BUTTON' });
  smallButton.getBoundingClientRect = () => ({ top: 710, bottom: 750, height: 40 });
  smallButton.closest = sel => sel === '#main-content' ? true : null;
  smallButton.matches = sel => sel === ':focus-visible';
  smallButton.scrollIntoView = opts => scrollCalls.push({ el: 'smallButton', opts });

  const document = {
    activeElement: null,
    addEventListener: docTarget.addEventListener,
    querySelector: sel => sel === '.mobile-navigation' ? navigation : null,
  };
  const window = { requestAnimationFrame: fn => fn() };

  vm.runInNewContext(readJs('mobile-navigation.js'), { document, window });

  document.activeElement = tallVisibleSection;
  docTarget.dispatchEvent({ type: 'focusin', target: tallVisibleSection });
  assert.equal(scrollCalls.length, 0);

  document.activeElement = tallHiddenArticle;
  docTarget.dispatchEvent({ type: 'focusin', target: tallHiddenArticle });
  assert.equal(scrollCalls.length, 1);
  assert.equal(scrollCalls[0].el, 'hiddenHeading');
  assert.equal(scrollCalls[0].opts.block, 'start');
  assert.equal(scrollCalls[0].opts.inline, 'nearest');
  assert.equal(scrollCalls[0].opts.behavior, 'instant');

  document.activeElement = smallButton;
  docTarget.dispatchEvent({ type: 'focusin', target: smallButton });
  assert.equal(scrollCalls.length, 2);
  assert.equal(scrollCalls[1].el, 'smallButton');
  assert.equal(scrollCalls[1].opts.block, 'center');
  assert.equal(scrollCalls[1].opts.inline, 'nearest');
  assert.equal(scrollCalls[1].opts.behavior, 'instant');
});
