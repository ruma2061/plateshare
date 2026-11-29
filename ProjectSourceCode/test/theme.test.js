const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = readFileSync(path.join(__dirname, '../src/resources/js/theme.js'), 'utf8');

function openPage({ saved = null, systemDark = false, storageBlocked = false } = {}) {
  const documentEvents = new Map();
  const windowEvents = new Map();
  const systemEvents = new Map();
  const selectEvents = new Map();
  const attributes = new Map();
  const control = { hidden: true };
  const select = {
    value: 'system', parentElement: control,
    addEventListener: (event, callback) => selectEvents.set(event, callback),
  };
  const system = { matches: systemDark, addEventListener: (event, callback) => systemEvents.set(event, callback) };
  const document = {
    documentElement: { setAttribute: (name, value) => attributes.set(name, value) },
    getElementById: id => id === 'theme-preference' ? select : null,
    addEventListener: (event, callback) => documentEvents.set(event, callback),
  };
  const window = {
    localStorage: {
      getItem() { if (storageBlocked) throw new Error('Storage blocked'); return saved; },
      setItem(key, value) { if (storageBlocked) throw new Error('Storage blocked'); saved = value; },
      removeItem() { if (storageBlocked) throw new Error('Storage blocked'); saved = null; },
    },
    matchMedia: () => system,
    addEventListener: (event, callback) => windowEvents.set(event, callback),
  };
  vm.runInNewContext(source, { window, document });
  return {
    control, select,
    theme: () => attributes.get('data-bs-theme'),
    saved: () => saved,
    ready() { documentEvents.get('DOMContentLoaded')(); },
    choose(value) { select.value = value; selectEvents.get('change')(); },
    changeSystem(dark) { system.matches = dark; systemEvents.get('change')(); },
    changeStorage(key, newValue) { windowEvents.get('storage')({ key, newValue }); },
  };
}

test('first visit follows the system before the header loads', () => {
  for (const systemDark of [false, true]) {
    const page = openPage({ systemDark });
    assert.equal(page.theme(), systemDark ? 'dark' : 'light');
    assert.equal(page.control.hidden, true);
    page.ready();
    assert.equal(page.control.hidden, false);
    assert.equal(page.select.value, 'system');
  }
});

test('existing light and dark preferences survive the new picker', () => {
  for (const saved of ['light', 'dark']) {
    const page = openPage({ saved, systemDark: saved === 'light' });
    assert.equal(page.theme(), saved);
    page.ready();
    assert.equal(page.select.value, saved);
  }
  const page = openPage({ saved: 'invalid', systemDark: true });
  page.ready();
  assert.equal(page.theme(), 'dark');
  assert.equal(page.select.value, 'system');
});

test('explicit choices persist and selecting System resumes live device changes', () => {
  const page = openPage();
  page.ready();
  page.choose('dark');
  assert.equal(page.saved(), 'dark');
  assert.equal(openPage({ saved: page.saved() }).theme(), 'dark');
  page.changeSystem(true);
  page.choose('light');
  assert.equal(page.theme(), 'light');
  assert.equal(page.saved(), 'light');
  page.changeSystem(false);
  page.changeSystem(true);
  assert.equal(page.theme(), 'light');
  page.choose('system');
  assert.equal(page.saved(), null);
  assert.equal(page.theme(), 'dark');
  page.changeSystem(false);
  assert.equal(page.theme(), 'light');
  assert.equal(page.select.value, 'system');
});

test('other tabs update both the picker and the theme when storage changes or clears', () => {
  const page = openPage({ saved: 'light', systemDark: true });
  page.ready();
  page.changeStorage('other-key', 'dark');
  assert.equal(page.theme(), 'light');
  page.changeStorage('plateshare-theme', 'dark');
  assert.equal(page.theme(), 'dark');
  assert.equal(page.select.value, 'dark');
  page.changeStorage('plateshare-theme', null);
  assert.equal(page.select.value, 'system');
  page.changeStorage('plateshare-theme', 'light');
  page.changeStorage(null, null);
  assert.equal(page.theme(), 'dark');
  assert.equal(page.select.value, 'system');
});

test('when storage is unavailable the picker still works for the current page', () => {
  const page = openPage({ systemDark: true, storageBlocked: true });
  page.ready();
  page.choose('light');
  assert.equal(page.theme(), 'light');
  page.choose('system');
  assert.equal(page.theme(), 'dark');
});
