// Captures what the user does on the page (clicks, typed values, submits)
// and forwards it to the Skill Recorder side panel.
(() => {
  const describe = (el) => {
    if (!el || !el.tagName) return {};
    const isField = /^(input|textarea|select)$/i.test(el.tagName);
    const text = (isField ? '' : el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 80);
    return {
      tag: el.tagName.toLowerCase(),
      id: el.id || undefined,
      name: el.getAttribute('name') || undefined,
      type: el.getAttribute('type') || undefined,
      label: el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('title') || undefined,
      text: text || undefined,
      href: el.closest('a')?.href || undefined,
    };
  };
  const send = (kind, detail) => {
    try {
      chrome.runtime.sendMessage({ __sr: true, kind, url: location.href, at: Date.now(), ...detail }).catch(() => {});
    } catch {
      // extension reloaded; ignore
    }
  };

  document.addEventListener(
    'click',
    (e) => {
      const el = e.target.closest('a,button,[role=button],[role=option],[role=tab],input,select,label,li') || e.target;
      send('click', { target: describe(el) });
    },
    true,
  );

  document.addEventListener(
    'change',
    (e) => {
      const el = e.target;
      if (!el || !('value' in el)) return;
      const secret = el.type === 'password' || /pass|otp|cvv|card/i.test(el.name || el.id || '');
      send('input', { target: describe(el), value: secret ? '[redacted]' : String(el.value).slice(0, 200) });
    },
    true,
  );

  document.addEventListener('submit', (e) => send('submit', { target: describe(e.target) }), true);
})();
