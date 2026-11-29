(() => {
  const key = 'plateshare-theme';
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  const preferenceFor = value => value === 'light' || value === 'dark' ? value : 'system';
  let preference = 'system';
  let select;

  try {
    preference = preferenceFor(window.localStorage.getItem(key));
  } catch { /* The current page can still switch appearance. */ }

  function applyTheme() {
    const deviceTheme = system.matches ? 'dark' : 'light';
    document.documentElement.setAttribute('data-bs-theme', preference === 'system' ? deviceTheme : preference);
    if (select) select.value = preference;
  }

  // The script runs before the stylesheets to apply existing preferences on first paint.
  applyTheme();
  document.addEventListener('DOMContentLoaded', () => {
    select = document.getElementById('theme-preference');
    if (!select) return;
    select.value = preference;
    select.parentElement.hidden = false;
    select.addEventListener('change', () => {
      preference = preferenceFor(select.value);
      applyTheme();
      try {
        if (preference === 'system') window.localStorage.removeItem(key);
        else window.localStorage.setItem(key, preference);
      } catch { /* Keep this choice until the page closes. */ }
    });
  });

  system.addEventListener('change', () => { if (preference === 'system') applyTheme(); });
  window.addEventListener('storage', event => {
    if (event.key !== key && event.key !== null) return;
    preference = preferenceFor(event.newValue);
    applyTheme();
  });
})();
