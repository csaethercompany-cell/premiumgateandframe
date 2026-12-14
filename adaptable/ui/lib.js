/* Shared helpers for every Adaptable screen. */
(function () {
  const A = window.A = {};

  /* In the desktop app, calls go to the main process. In the development browser, to dev-server.js. */
  A.call = async function (method, args) {
    const res = window.adaptable
      ? await window.adaptable.call(method, args)
      : await (await fetch('api/' + encodeURIComponent(method), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args || {}) })).json();
    if (!res.ok) { const e = new Error(res.error); e.userError = true; throw e; }
    return res.value;
  };
  /* Same as call, but shows the error to the person and returns null. */
  A.try = async function (method, args) {
    try { return await A.call(method, args); } catch (e) { A.toast(e.message, 'err'); return null; }
  };

  A.esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  A.money = (cents, cur) => (cur || 'KSh') + ' ' + (Math.round(cents) / 100).toLocaleString('en-KE', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  A.qty = q => (Math.round(q * 1000) / 1000).toLocaleString('en-KE', { maximumFractionDigits: 3 });
  A.date = iso => iso ? new Date(iso).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  /* A calendar day kept as YYYY-MM-DD (like a quotation's valid-until), shown without any time zone shift. */
  A.dayText = d => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }) : (d || ''); };
  A.dateShort = iso => iso ? new Date(iso).toLocaleDateString('en-KE', { day: 'numeric', month: 'short' }) : '';
  A.time = iso => iso ? new Date(iso).toLocaleString('en-KE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  A.initials = name => String(name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();
  A.$ = (sel, root) => (root || document).querySelector(sel);
  A.$$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  A.num = v => { const n = parseFloat(String(v).replace(/[, ]/g, '')); return Number.isFinite(n) ? n : 0; };
  A.isApprover = u => u && (u.role === 'owner' || u.role === 'admin');
  A.isManager = u => u && (u.role === 'owner' || u.role === 'admin' || u.role === 'accountant');

  /* ---------- look: A.applyLook lives in logo.js ---------- */

  /* Picks the main colours out of a logo, so the company's look matches its brand. */
  A.coloursFromImage = function (dataUrl) {
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas'); const n = 64; c.width = n; c.height = n;
        const g = c.getContext('2d'); g.drawImage(img, 0, 0, n, n);
        let px; try { px = g.getImageData(0, 0, n, n).data; } catch (e) { resolve([]); return; }
        const buckets = {};
        for (let i = 0; i < px.length; i += 4) {
          const [r, gg, b, a] = [px[i], px[i + 1], px[i + 2], px[i + 3]];
          if (a < 200) continue;
          const max = Math.max(r, gg, b), min = Math.min(r, gg, b);
          if (max > 235 && min > 220) continue;          // near white
          if (max < 25) continue;                         // near black
          if (max - min < 28) continue;                   // grey
          const k = (r >> 5) + ',' + (gg >> 5) + ',' + (b >> 5);
          const e = buckets[k] || (buckets[k] = { n: 0, r: 0, g: 0, b: 0 });
          e.n++; e.r += r; e.g += gg; e.b += b;
        }
        const hex = v => ('0' + Math.round(v).toString(16)).slice(-2);
        resolve(Object.values(buckets).sort((a, b) => b.n - a.n).slice(0, 6).map(e => '#' + hex(e.r / e.n) + hex(e.g / e.n) + hex(e.b / e.n)));
      };
      img.onerror = () => resolve([]);
      img.src = dataUrl;
    });
  };

  /* ---------- toast, modal, drawer ---------- */
  A.toast = function (msg, kind) {
    let box = A.$('.toasts');
    if (!box) { box = document.createElement('div'); box.className = 'toasts'; document.body.appendChild(box); }
    const t = document.createElement('div'); t.className = 'toast ' + (kind || ''); t.textContent = msg; box.appendChild(t);
    if (kind === 'err' && A.motion) A.motion.error();
    setTimeout(() => t.remove(), kind === 'err' ? 6000 : 3200);
  };
  A.touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  A.modal = function (html, opts) {
    A.closeModal();
    const o = document.createElement('div'); o.className = 'overlay'; o.id = 'overlay';
    o.innerHTML = '<div class="modal ' + ((opts && opts.wide) ? 'wide' : '') + ((opts && opts.sheet) ? ' sheet' : '') + '" role="dialog" aria-modal="true">' + html + '</div>';
    o.addEventListener('mousedown', e => { if (e.target === o && !(opts && opts.sticky)) A.closeModal(); });
    document.body.appendChild(o);
    const f = o.querySelector('[autofocus]') || o.querySelector('input, select, textarea, button.primary');
    // On a phone, focusing a box pops up the keyboard over the form, so only buttons get focus there.
    if (f && !(A.touch && /^(INPUT|SELECT|TEXTAREA)$/.test(f.tagName))) setTimeout(() => f.focus(), 30);
    A.$$('[data-close]', o).forEach(b => b.addEventListener('click', A.closeModal));
    return o.firstChild;
  };
  A.closeModal = function () { const o = A.$('#overlay'); if (o) o.remove(); };
  A.modalOpen = () => !!A.$('#overlay');
  /* Kenyan date, YYYY-MM-DD, same rule as the business rules use. */
  A.today = () => new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
  A.usesExpiry = () => !!(A.state.settings && (A.state.settings.features || []).indexOf('expiry_dates') >= 0);
  A.drawer = function (html) {
    A.closeDrawer();
    const back = document.createElement('div'); back.className = 'overlay'; back.id = 'drawer-back'; back.style.background = 'rgba(15,20,25,.25)';
    back.addEventListener('mousedown', A.closeDrawer);
    const d = document.createElement('aside'); d.className = 'drawer'; d.id = 'drawer'; d.innerHTML = html;
    document.body.append(back, d);
    A.$$('[data-close]', d).forEach(b => b.addEventListener('click', A.closeDrawer));
    return d;
  };
  A.closeDrawer = function () { ['#drawer', '#drawer-back'].forEach(s => { const e = A.$(s); if (e) e.remove(); }); };
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { A.closeModal(); A.closeDrawer(); } });

  A.confirm = function (title, body, okLabel) {
    return new Promise(resolve => {
      const m = A.modal('<div class="mh"><h2>' + A.esc(title) + '</h2></div><p>' + body + '</p><div class="row end"><button class="btn" data-no>Cancel</button><button class="btn primary" data-yes>' + A.esc(okLabel || 'Yes') + '</button></div>');
      m.querySelector('[data-no]').onclick = () => { A.closeModal(); resolve(false); };
      m.querySelector('[data-yes]').onclick = () => { A.closeModal(); resolve(true); };
    });
  };

  /* A PIN pad that resolves with the typed PIN, or null if cancelled. */
  A.pinPad = function (title, subtitle) {
    return new Promise(resolve => {
      const m = A.modal('<div class="c" style="text-align:center"><h2>' + A.esc(title) + '</h2><p class="muted">' + A.esc(subtitle || '') + '</p>' +
        '<div class="pin-dots">' + '<i></i>'.repeat(4) + '</div><div class="pad">' +
        [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => '<button data-d="' + n + '">' + n + '</button>').join('') +
        '<button data-back aria-label="Delete">' + A.icon('backspace', 24) + '</button><button data-d="0">0</button><button data-ok class="ok" aria-label="Done" style="background:var(--primary);color:#fff">' + A.icon('check', 24) + '</button></div>' +
        '<p><button class="btn ghost" data-cancel>Cancel</button></p></div>', { sticky: true });
      let pin = '';
      if (document.activeElement) document.activeElement.blur();
      const dots = () => { const box = m.querySelector('.pin-dots'); const n = Math.max(4, pin.length); box.innerHTML = Array.from({ length: n }, (_, i) => '<i class="' + (i < pin.length ? 'on' : '') + '"></i>').join(''); };
      const done = v => { document.removeEventListener('keydown', key); A.closeModal(); resolve(v); };
      const key = e => { if (/^\d$/.test(e.key)) { e.preventDefault(); add(e.key); } else if (e.key === 'Backspace') { e.preventDefault(); pin = pin.slice(0, -1); dots(); } else if (e.key === 'Enter') { e.preventDefault(); if (pin.length >= 4) done(pin); } };
      const add = d => { if (pin.length < 8) { pin += d; dots(); } };
      m.querySelectorAll('[data-d]').forEach(b => b.onclick = () => add(b.dataset.d));
      m.querySelector('[data-back]').onclick = () => { pin = pin.slice(0, -1); dots(); };
      m.querySelector('[data-ok]').onclick = () => { if (pin.length >= 4) done(pin); };
      m.querySelector('[data-cancel]').onclick = () => done(null);
      document.addEventListener('keydown', key);
    });
  };

  /* ---------- icons (simple line icons) ---------- */
  const P = {
    wallet: 'M3 7h15a3 3 0 0 1 3 3v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7zM3 7l12-4v4M16 14h2',
    more: 'M4 6h16M4 12h16M4 18h16',
    chev: 'M6 15l6-6 6 6',
    sell: 'M3 4h2l2.4 10.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 1.9-1.4L21 8H6.2M9 20.5a1 1 0 1 0 0-.01M18 20.5a1 1 0 1 0 0-.01',
    stock: 'M3 7l9-4 9 4-9 4-9-4zm0 0v10l9 4 9-4V7M12 11v10',
    products: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
    purchases: 'M6 2h9l5 5v15H6zM15 2v5h5M9 13h8M9 17h8M9 9h3',
    transfers: 'M4 8h13l-4-4M20 16H7l4 4',
    approvals: 'M9 12l2 2 4-4M12 3l7 3v6c0 4.5-3 7.7-7 9-4-1.3-7-4.5-7-9V6z',
    reports: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
    settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
    search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3',
    help: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01',
    out: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
    close: 'M18 6L6 18M6 6l12 12',
    plus: 'M12 5v14M5 12h14',
    trash: 'M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6',
    print: 'M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z',
    box: 'M21 16V8l-9-5-9 5v8l9 5 9-5zM3.3 7L12 12l8.7-5M12 22V12',
    cash: 'M2 6h20v12H2zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 12h.01M18 12h.01',
    phone: 'M7 2h10v20H7zM11 18h2',
    card: 'M2 5h20v14H2zM2 10h20',
    bank: 'M3 10h18L12 4zM5 10v8M9 10v8M15 10v8M19 10v8M3 20h18',
    credit: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM19 8v6M22 11h-6',
    check: 'M20 6L9 17l-5-5',
    quote: 'M6 2h9l5 5v15H6zM15 2v5h5M9 12h8M9 16h5M9 8h2',
    up: 'M12 19V5M5 12l7-7 7 7',
    down: 'M12 5v14M19 12l-7 7-7-7',
    upload: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12',
    wrench: 'M14.7 6.3a4 4 0 0 0 5 5L22 13.6l-8.4 8.4-2.3-2.3a4 4 0 0 0-5-5L2 10.4 10.4 2l2.3 2.3a4 4 0 0 0 2 2zM7 17l-4 4',
    utensils: 'M4 2v7a3 3 0 0 0 3 3v10M10 2v7a3 3 0 0 1-3 3M7 2v6M18 22V2c-2.2 0-4 2.5-4 6v5h4',
    glass: 'M6 3h12l-1 7a5 5 0 0 1-10 0L6 3zM12 15v6M8 21h8M6.5 7h11',
    pill: 'M10.5 20.5a5 5 0 0 1-7-7l10-10a5 5 0 0 1 7 7zM8.5 8.5l7 7',
    scissors: 'M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM20 4L8.1 15.9M14.5 14.5L20 20M8.1 8.1L12 12',
    backspace: 'M21 4H8l-7 8 7 8h13a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zM18 9l-6 6M12 9l6 6',
    user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
    users: 'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
    split: 'M16 3h5v5M8 3H3v5M21 3l-7 7M3 3l7 7M12 22v-8',
    brush: 'M9.06 11.9l8.07-8.06a2.85 2.85 0 1 1 4.03 4.03l-8.06 8.08M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 0 0-3-3.02z',
    command: 'M18 3a3 3 0 0 0-3 3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 0 0 0-6z'
  };
  A.icon = (name, size) => '<svg width="' + (size || 20) + '" height="' + (size || 20) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + (P[name] || '') + '"/></svg>';

})();

/* One sliding highlight for segments, tabs, categories and the sidebar: when the chosen item changes,
 * the metal pill glides to it and a sheen runs across, instead of the colour just jumping. */
(function () {
  const SEL = '.seg, .tabs, .cats, .navs';
  let pending = false;
  function place() {
    pending = false;
    document.querySelectorAll(SEL).forEach(c => {
      const on = c.querySelector(':scope > button.on');
      let ind = c.querySelector(':scope > .ind');
      if (!on || !on.offsetWidth) { if (ind) ind.style.opacity = 0; return; }
      if (!ind) { ind = document.createElement('span'); ind.className = 'ind'; ind.style.transition = 'none'; c.prepend(ind); c.classList.add('has-ind'); }
      const key = [on.offsetLeft, on.offsetTop, on.offsetWidth, on.offsetHeight].join(',');
      if (ind.dataset.k === key) return;
      const first = !ind.dataset.k; ind.dataset.k = key;
      ind.style.width = on.offsetWidth + 'px'; ind.style.height = on.offsetHeight + 'px';
      ind.style.transform = 'translate(' + on.offsetLeft + 'px,' + on.offsetTop + 'px)'; ind.style.opacity = 1;
      void ind.offsetWidth;
      if (first) ind.style.transition = '';
      else { ind.classList.remove('moved'); void ind.offsetWidth; ind.classList.add('moved'); }
    });
  }
  const ask = () => { if (!pending) { pending = true; requestAnimationFrame(place); } };
  new MutationObserver(ask).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  window.addEventListener('resize', ask);
  document.fonts && document.fonts.ready.then(ask);
})();


/* Data reveals: when a screen of figures appears, rows slide in one after another, totals count up to
 * their value and chart bars grow. Everything is on the screen and usable at once: the reveal only
 * decorates it, uses transform and opacity alone, and is skipped in Professional or with animations off. */
(function () {
  const A = window.A;
  const ROWS = 14;
  function countUp(el, dur) {
    const final = el.textContent.trim();
    const m = /^(\D*?)(-?[\d,]+(?:\.(\d+))?)(\D*)$/.exec(final);
    if (!m) return;
    const target = parseFloat(m[2].replace(/,/g, '')), dec = m[3] ? m[3].length : 0;
    if (!isFinite(target) || target === 0) return;
    const t0 = performance.now();
    const fmt = v => m[1] + v.toLocaleString('en-KE', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + m[4];
    const tick = now => {
      if (!el.isConnected) return;
      const q = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - q, 3);
      el.textContent = q < 1 ? fmt(dec ? target * e : Math.round(target * e)) : final;
      if (q < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  /* Styles: 'pro' precise and quick, 'normal' gentle, 'liquid' fuller and glassy, 'still' nothing moves. */
  const FX = { pro: { count: 520, rows: 18 }, normal: { count: 650, rows: ROWS }, liquid: { count: 900, rows: ROWS } };
  A.reveal = function (root) {
    const fx = FX[A.lookState && A.lookState.fx];
    if (!root || !fx) return;
    let i = 0;
    root.querySelectorAll('table.t tr').forEach(tr => {
      if (tr.querySelector('th') || i >= fx.rows) return;
      tr.classList.add('rv'); tr.style.setProperty('--i', i++);
    });
    root.querySelectorAll('.kpi').forEach((k, n) => { k.classList.remove('rv-kpi'); void k.offsetWidth; k.classList.add('rv-kpi'); k.style.setProperty('--i', n); });
    root.querySelectorAll('.kpi .v').forEach(v => countUp(v, fx.count));
    root.querySelectorAll('.chart-card').forEach(c => { c.classList.remove('rv-chart'); void c.offsetWidth; c.classList.add('rv-chart'); });
    root.querySelectorAll('.bars .bar').forEach((b, n) => { b.classList.add('rv-bar'); b.style.setProperty('--i', n); });
  };
})();
