// Theme switch: .dark class on <html>, preference in localStorage.
// Charts and inline chart colors listen for the 'themechange' event.
(() => {
  const KEY = 'spending-theme';
  const root = document.documentElement;
  const apply = (t) => root.classList.toggle('dark', t === 'dark');
  let saved = null;
  try { saved = localStorage.getItem(KEY); } catch (e) { /* private mode */ }
  apply(saved || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#theme-toggle')) return;
    const next = root.classList.contains('dark') ? 'light' : 'dark';
    apply(next);
    try { localStorage.setItem(KEY, next); } catch (e) { /* private mode */ }
    window.dispatchEvent(new CustomEvent('themechange', { detail: next }));
  });
})();