// Included only in the self-contained Pages build.
(() => {
  'use strict';
  if (!/^https?:$/.test(location.protocol)) return;
  const current = Number(document.currentScript.dataset.cmVersion);
  const address = new URL(location.href);
  const attempted = Number(address.searchParams.get('cm-update'));
  if (address.searchParams.has('cm-update')) {
    address.searchParams.delete('cm-update');
    history.replaceState(history.state, '', address);
  }

  let active = false;
  let checking = false;
  let offered = 0;
  let lastCheck = 0;
  for (const event of ['pointerdown', 'keydown', 'input', 'change', 'click']) {
    document.addEventListener(event, () => { active = true; }, { capture: true, once: true });
  }

  function updatedURL(version) {
    const url = new URL(location.href);
    url.searchParams.set('cm-update', version);
    return url;
  }

  function offer(version) {
    document.getElementById('site-update')?.remove();
    const notice = document.createElement('aside');
    notice.id = 'site-update';
    notice.className = 'container';
    notice.innerHTML = '<span role="status"></span><a target="_blank" rel="noopener">在新标签页打开 ↗</a>' +
      '<button type="button" class="plain">稍后</button>';
    const link = notice.querySelector('a');
    link.href = updatedURL(version);
    link.onclick = () => { link.href = updatedURL(version); };
    notice.querySelector('button').onclick = () => notice.remove();
    document.querySelector('main').after(notice);
    notice.querySelector('span').textContent = '新版可用';
  }

  async function check() {
    if (checking || document.hidden) return;
    checking = true;
    lastCheck = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    const options = { signal: controller.signal, redirect: 'error', referrerPolicy: 'no-referrer' };
    try {
      const manifest = await fetch('version.json', { ...options, cache: 'no-store' });
      if (!manifest.ok) return;
      const { version } = await manifest.json();
      // A stale manifest cannot roll a page back.
      if (!Number.isSafeInteger(version) || version <= current || version <= offered) return;

      // A new query bypasses the browser's previous URL, but Pages CDN
      // nodes can still serve old HTML. Verify the complete page first.
      const url = updatedURL(version);
      url.hash = '';
      const response = await fetch(url, { ...options, cache: 'reload' });
      if (!response.ok) return;
      const html = await response.text();
      if (!html.includes('data-cm-version="' + version + '"') || !html.trimEnd().endsWith('</html>')) return;
      if (document.hidden) {
        lastCheck = 0;
        return;
      }
      offered = version;
      // Recheck activity after both requests. If a previous navigation
      // still got stale HTML, offer a manual retry instead of looping.
      if (version === attempted || active || document.querySelector('dialog[open], input:focus, select:focus')) offer(version);
      else location.replace(updatedURL(version));
    } catch {
      // The current page is complete. A connection failure can wait.
    } finally {
      clearTimeout(timeout);
      checking = false;
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (Date.now() - lastCheck > 60000) check();
  });
  window.addEventListener('pageshow', event => { if (event.persisted) check(); });
  window.addEventListener('online', check);
  setInterval(check, 5 * 60 * 1000);
  check();
})();
