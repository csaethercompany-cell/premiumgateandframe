/* Shared helpers for every Adaptable screen. */
(function () {
  const A = window.A = {};

  /* In the desktop app, calls go to the main process. On the Liquid HQ phone app, sealed through HQ to the shop
     computer (hq/public/tunnel.js). On a phone on the shop Wi-Fi and in the development browser, to the computer. */
  A.call = async function (method, args) {
    const res = window.adaptable
      ? await window.adaptable.call(method, args)
      : window.lqTunnel ? await window.lqTunnel.call(method, args)
      : await (await fetch('api/' + encodeURIComponent(method), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args || {}) })).json();
    if (!res.ok) { const e = new Error(res.error); e.userError = true; throw e; }
    return res.value;
  };
  /* Same as call, but shows the error to the person and returns null. */
  A.try = async function (method, args) {
    try { return await A.call(method, args); } catch (e) { A.toast(e.message, 'err'); return null; }
  };

  A.esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Whole shillings print without cents; anything with cents always prints both digits (KSh 410.50, never 410.5).
  A.money = (cents, cur) => { const c = Math.round(cents); return (cur || 'KSh') + ' ' + (c / 100).toLocaleString('en-KE', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 }); };
  // A whole number with thousands commas (points, counts): 12,480.
  A.int = n => Math.round(Number(n) || 0).toLocaleString('en-KE');
  /* A product's size or colour (its variant) apart from the rest of its name: "V Groove Gate Rollers 30mm" with
     variant "30mm" gives base "V Groove Gate Rollers". joined = the name ends with the size, so the till can show the
     sizes of one item together and the product form can edit name and size apart, then put them back together. */
  A.sizeSplit = p => {
    const n = String((p && p.name) || '').trim(), v = String((p && p.variant) || '').trim();
    if (v && n.length > v.length + 1 && n.toLowerCase().endsWith(' ' + v.toLowerCase())) return { base: n.slice(0, n.length - v.length).trim(), size: v, joined: true };
    return { base: n, size: v, joined: false };
  };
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
    // It leaves the way it came (a phone: back up under the top edge), never just vanishes.
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 320); }, kind === 'err' ? 6000 : 3200);
  };
  A.touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  /* On a phone or tablet Liquid behaves like an app, not a web page:
     - hover effects are taken out (a finger has no hover: a tap left a card lifted, or needed a second tap);
     - presses show at once and ease back (iPhone shows :active only when the page listens for touches);
     - html.touch lets style.css give buttons the soft press and stop double-tap zoom and text picking. */
  if (A.touch) {
    document.documentElement.classList.add('touch');
    document.addEventListener('touchstart', () => {}, { passive: true });
    const parts = sel => { const out = []; let d = 0, cur = ''; for (const ch of sel) { if (ch === '(') d++; if (ch === ')') d--; if (ch === ',' && !d) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out; };
    const strip = list => { for (let i = list.length - 1; i >= 0; i--) { const r = list[i];
      if (r.cssRules && !r.selectorText) { strip(r.cssRules); continue; }
      if (!r.selectorText || r.selectorText.indexOf(':hover') < 0) continue;
      const keep = parts(r.selectorText).filter(x => x.indexOf(':hover') < 0);
      if (keep.length) r.selectorText = keep.join(','); else (r.parentRule || r.parentStyleSheet).deleteRule(i); } };
    Array.from(document.styleSheets).forEach(sh => { try { strip(sh.cssRules); } catch (e) { /* not ours */ } });
  }
  // A phone held upright: dialogs are sheets, and pages and sheets move like iPhone's own (looks.css, ON A PHONE).
  A.phone = () => A.touch && innerWidth <= 760;
  const sheetState = () => document.documentElement.classList.toggle('sheet-open', !!A.$('#overlay'));
  A.modal = function (html, opts) {
    A.closeModal(true); // one sheet in place of another: the old one goes at once, the new one rises
    const o = document.createElement('div'); o.className = 'overlay'; o.id = 'overlay';
    o.innerHTML = '<div class="modal ' + ((opts && opts.wide) ? 'wide' : '') + ((opts && opts.sheet) ? ' sheet' : '') + '" role="dialog" aria-modal="true">' + html + '</div>';
    o.addEventListener('mousedown', e => { if (e.target === o && !(opts && opts.sticky)) A.closeModal(); });
    document.body.appendChild(o);
    const f = o.querySelector('[autofocus]') || o.querySelector('input, select, textarea, button.primary');
    // On a phone, focusing a box pops up the keyboard over the form, so only buttons get focus there.
    if (f && !(A.touch && /^(INPUT|SELECT|TEXTAREA)$/.test(f.tagName))) setTimeout(() => f.focus(), 30);
    A.$$('[data-close]', o).forEach(b => b.addEventListener('click', A.closeModal));
    if (A.phone()) { sheetDrag(o, o.firstChild, !(opts && opts.sticky)); sheetState(); }
    return o.firstChild;
  };
  /* On a phone a dialog is a sheet from the bottom: a grabber on top, and pulled down from its top it follows the
     finger and closes past a short distance (or springs back). A sheet that must be answered (PIN) springs back. */
  function sheetDrag(o, m, canClose) {
    const g = document.createElement('div'); g.className = 'grabber'; g.setAttribute('aria-hidden', 'true'); m.prepend(g);
    let y0 = null, dy = 0, t0 = 0;
    m.addEventListener('touchstart', e => {
      const t = e.touches[0], r = m.getBoundingClientRect();
      if (m.scrollTop > 0 || t.clientY - r.top > 72 || e.target.closest('input, select, textarea, button')) { y0 = null; return; }
      y0 = t.clientY; dy = 0; t0 = Date.now(); m.style.transition = 'none';
    }, { passive: true });
    m.addEventListener('touchmove', e => {
      if (y0 === null) return;
      dy = Math.max(0, e.touches[0].clientY - y0);
      m.style.transform = 'translateY(' + (canClose ? dy : Math.sqrt(dy) * 4) + 'px)';
    }, { passive: true });
    m.addEventListener('touchend', () => {
      if (y0 === null) return;
      y0 = null;
      m.style.transition = 'transform .32s cubic-bezier(.2,.9,.25,1)';
      const fast = dy / Math.max(1, Date.now() - t0) > 0.6;
      if (canClose && (dy > 110 || (fast && dy > 30))) {
        // Flicked or pulled far enough: it carries on down from where the finger let go, at the finger's speed.
        m.style.transition = 'transform ' + (fast ? '.24s' : '.32s') + ' cubic-bezier(.32,.72,0,1)';
        m.style.transform = 'translateY(105%)';
        leave(o, true);
      } else { m.style.transition = 'transform .5s cubic-bezier(.32,.72,0,1)'; m.style.transform = ''; }
    });
  }
  /* Closing: on a phone the sheet slides back down and the page behind settles back in place; elsewhere it goes at once.
     The overlay stops being "the dialog" at once (no id, no taps), so a new one can open while this one leaves. */
  function leave(o, dragged) {
    o.removeAttribute('id'); o.classList.add('closing'); if (dragged) o.classList.add('dragged');
    sheetState();
    setTimeout(() => o.remove(), 340);
  }
  A.closeModal = function (instant) {
    const o = A.$('#overlay'); if (!o) return;
    if (instant === true || !A.phone() || document.documentElement.dataset.motion === 'off') { o.remove(); sheetState(); return; }
    leave(o);
  };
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

  /* Asks for a PIN and resolves with it, or null if cancelled. On a computer it is a normal sign-in box:
   * type the PIN and press Enter. A keypad is there for touch screens (shown at once on a phone or tablet). */
  A.pinPad = function (title, subtitle, opts) {
    // On a phone: a sheet like the iPhone's own passcode screen (dots, round keys, the arrow key signs in).
    if (A.touch && innerWidth <= 760) return phonePin(title, subtitle, opts || {});
    return new Promise(resolve => {
      const check = (opts || {}).check;
      const m = A.modal('<form class="pin-form" autocomplete="off"><div class="pin-head"><span class="avatar big">' + A.esc(A.initials(String(title).replace(/^Hi\s+/, ''))) + '</span>' +
        '<div><h2>' + A.esc(title) + '</h2><p class="muted">' + A.esc(subtitle || '') + '</p></div></div>' +
        '<label class="field"><span>PIN</span><input id="pinIn" type="password" inputmode="numeric" maxlength="8" autocomplete="off" placeholder="4 to 8 numbers" autofocus></label>' +
        '<div class="pad' + (A.touch ? '' : ' hidden') + '">' +
        [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => '<button type="button" data-d="' + n + '">' + n + '</button>').join('') +
        '<button type="button" data-back aria-label="Delete">' + A.icon('backspace', 20) + '</button><button type="button" data-d="0">0</button><span></span></div>' +
        '<div class="row pin-actions"><button type="button" class="btn ghost small" data-padtoggle>' + (A.touch ? 'Hide keypad' : 'Use on-screen keypad') + '</button><span class="grow"></span>' +
        '<button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn primary">Sign in</button></div></form>', { sticky: true });
      const inp = m.querySelector('#pinIn'), pad = m.querySelector('.pad'), form = m.querySelector('form');
      if (m.querySelector('h2').textContent.indexOf('Hi ') !== 0) m.querySelector('[type=submit]').textContent = 'Approve';
      if (A.touch && inp) inp.readOnly = true;   // on a tablet the keypad types, so the keyboard does not cover it
      const clean = () => { inp.value = inp.value.replace(/\D/g, '').slice(0, 8); };
      inp.addEventListener('input', clean);
      const done = v => { document.removeEventListener('keydown', esc); A.closeModal(); resolve(v); };
      const esc = e => { if (e.key === 'Escape') { e.preventDefault(); done(null); } };
      const shake = () => { form.classList.remove('shake'); void form.offsetWidth; form.classList.add('shake'); };
      let busy = false;
      form.onsubmit = async e => {
        e.preventDefault(); clean();
        if (busy) return;
        if (inp.value.length < 4) { shake(); inp.focus(); return; }
        if (!check) return done(inp.value);
        busy = true; const r = await check(inp.value); busy = false;
        if (r === true) return done(inp.value);
        if (r === null) return done(null);
        shake(); inp.value = ''; if (r) A.toast(r, 'err'); if (!A.touch) inp.focus();
      };
      m.querySelectorAll('[data-d]').forEach(b => b.onclick = () => { if (inp.value.length < 8) inp.value += b.dataset.d; });
      m.querySelector('[data-back]').onclick = () => { inp.value = inp.value.slice(0, -1); };
      m.querySelector('[data-padtoggle]').onclick = e => { const on = pad.classList.toggle('hidden'); e.target.textContent = on ? 'Use on-screen keypad' : 'Hide keypad'; if (!A.touch) inp.focus(); };
      m.querySelector('[data-cancel]').onclick = () => done(null);
      document.addEventListener('keydown', esc);
      if (!A.touch) setTimeout(() => inp.focus(), 40);
    });
  };
  /* The PIN on a phone. Each key only lights one more dot (nothing else on the screen moves). With opts.check the
     PIN is tried here: a wrong one shakes the dots and empties them, the sheet stays (no closing and opening again). */
  function phonePin(title, subtitle, opts) {
    return new Promise(resolve => {
      const name = String(title).replace(/^Hi\s+/, '');
      const m = A.modal('<div class="ppin"><button type="button" class="ppin-x" data-cancel>Cancel</button>' +
        '<span class="avatar big">' + A.esc(A.initials(name)) + '</span><h2>' + A.esc(title) + '</h2><p class="muted ppin-sub">' + A.esc(subtitle || '') + '</p>' +
        '<div class="ppin-dots" aria-live="polite">' + '<i></i>'.repeat(4) + '</div>' +
        '<div class="ppin-pad">' + [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => '<button type="button" data-d="' + n + '">' + n + '</button>').join('') +
        '<button type="button" class="ppin-fn" data-back aria-label="Delete">' + A.icon('backspace', 24) + '</button><button type="button" data-d="0">0</button>' +
        '<button type="button" class="ppin-go" data-go aria-label="' + (/^Hi /.test(title) ? 'Sign in' : 'Approve') + '">' + A.icon('arrowRight', 26) + '</button></div></div>', { sticky: true });
      const dots = m.querySelector('.ppin-dots'), sub = m.querySelector('.ppin-sub'), go = m.querySelector('[data-go]');
      let pin = '', busy = false;
      const paint = () => {
        // 4 dots to start; a fifth to eighth appears as a longer PIN is typed.
        const want = Math.max(4, pin.length);
        while (dots.children.length < want) dots.appendChild(document.createElement('i'));
        while (dots.children.length > want) dots.lastChild.remove();
        Array.from(dots.children).forEach((d, i) => d.classList.toggle('on', i < pin.length));
        go.classList.toggle('ready', pin.length >= 4);
      };
      const done = v => { A.closeModal(); resolve(v); };
      const wrong = text => {
        dots.classList.remove('shake'); void dots.offsetWidth; dots.classList.add('shake');
        setTimeout(() => { pin = ''; paint(); }, 360);
        sub.textContent = text || 'That PIN is not right. Try again.'; sub.classList.add('bad');
      };
      const submit = async () => {
        if (busy) return;
        if (pin.length < 4) return wrong('Type at least 4 numbers.');
        if (!opts.check) return done(pin);
        busy = true; dots.classList.add('busy');
        let r; try { r = await opts.check(pin); } catch (e) { r = e.message; }
        busy = false; dots.classList.remove('busy');
        if (r === true) return done(pin);
        if (r === null) return done(null);
        wrong(r);
      };
      m.querySelectorAll('[data-d]').forEach(b => b.onclick = () => { if (busy || pin.length >= 8) return; pin += b.dataset.d; paint(); });
      m.querySelector('[data-back]').onclick = () => { if (busy) return; pin = pin.slice(0, -1); paint(); };
      go.onclick = submit;
      m.querySelector('[data-cancel]').onclick = () => { if (!busy) done(null); };
      paint();
    });
  }

  /* ---------- dropdowns ----------
   * The Windows list that a plain <select> opens looks decades old, so on a computer every select opens
   * Liquid's own list instead. The select itself stays the real control: its value, change events and
   * keyboard arrows all work as before. Phones keep their own picker, which suits them. */
  (function () {
    let open = null;
    function close() { if (!open) return; open.list.remove(); open.sel.classList.remove('dd-open'); open = null; document.removeEventListener('keydown', key, true); }
    function choose(i) {
      const sel = open.sel, o = open.opts[i];
      close();
      if (!o || o.disabled) return;
      if (sel.selectedIndex !== o.index) { sel.selectedIndex = o.index; sel.dispatchEvent(new Event('input', { bubbles: true })); sel.dispatchEvent(new Event('change', { bubbles: true })); }
      sel.focus();
    }
    function mark(i) {
      if (!open) return;
      open.at = Math.max(0, Math.min(open.opts.length - 1, i));
      open.items.forEach((el, k) => el.classList.toggle('at', k === open.at));
      const el = open.items[open.at]; if (el) el.scrollIntoView({ block: 'nearest' });
    }
    function key(e) {
      if (!open) return;
      if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); const s = open.sel; close(); s.focus(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); mark(open.at + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); mark(open.at - 1); }
      else if (e.key === 'Home') { e.preventDefault(); mark(0); }
      else if (e.key === 'End') { e.preventDefault(); mark(open.opts.length - 1); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(open.at); }
      else if (e.key.length === 1) {
        // Type the first letters to jump, like the Windows list.
        open.typed = (Date.now() - (open.typedAt || 0) < 800 ? open.typed || '' : '') + e.key.toLowerCase(); open.typedAt = Date.now();
        const k = open.opts.findIndex(o => o.text.toLowerCase().indexOf(open.typed) === 0); if (k >= 0) mark(k);
      }
      e.stopPropagation();
    }
    function show(sel) {
      close();
      const opts = Array.from(sel.options).map((o, index) => ({ index, text: o.textContent, disabled: o.disabled, hidden: o.hidden })).filter(o => !o.hidden);
      if (!opts.length) return;
      const list = document.createElement('div'); list.className = 'dd-list'; list.setAttribute('role', 'listbox');
      list.innerHTML = opts.map((o, k) => '<div class="dd-it' + (o.index === sel.selectedIndex ? ' on' : '') + (o.disabled ? ' off' : '') + '" role="option" data-k="' + k + '">' + A.esc(o.text) + '</div>').join('');
      document.body.appendChild(list);
      const r = sel.getBoundingClientRect(), vh = innerHeight, below = vh - r.bottom - 10, above = r.top - 10;
      const h = Math.min(list.scrollHeight, 320), up = below < Math.min(h, 200) && above > below;
      list.style.minWidth = Math.max(r.width, 160) + 'px';
      list.style.left = Math.min(r.left, innerWidth - Math.max(r.width, 160) - 8) + 'px';
      list.style.maxHeight = Math.max(120, Math.min(320, up ? above : below)) + 'px';
      if (up) list.style.bottom = (vh - r.top + 4) + 'px'; else list.style.top = (r.bottom + 4) + 'px';
      list.classList.add(up ? 'up' : 'down');
      open = { sel, list, opts, items: Array.from(list.children), at: Math.max(0, opts.findIndex(o => o.index === sel.selectedIndex)) };
      sel.classList.add('dd-open');
      mark(open.at);
      list.addEventListener('mousedown', e => { e.preventDefault(); const it = e.target.closest('.dd-it'); if (it) choose(+it.dataset.k); });
      list.addEventListener('mousemove', e => { const it = e.target.closest('.dd-it'); if (it) mark(+it.dataset.k); });
      document.addEventListener('keydown', key, true);
    }
    document.addEventListener('mousedown', e => {
      if (open && !open.list.contains(e.target)) { const same = e.target === open.sel; close(); if (same) { e.preventDefault(); return; } }
      const sel = e.target.closest && e.target.closest('select');
      if (!sel || A.touch || sel.disabled || sel.multiple || sel.size > 1 || e.button !== 0) return;
      e.preventDefault(); sel.focus(); show(sel);
    }, true);
    // Alt+Down or F4 opens the list from the keyboard, as Windows does.
    document.addEventListener('keydown', e => {
      const sel = document.activeElement;
      if (!open && sel && sel.tagName === 'SELECT' && !A.touch && ((e.altKey && e.key === 'ArrowDown') || e.key === 'F4')) { e.preventDefault(); show(sel); }
    });
    addEventListener('resize', close);
    document.addEventListener('scroll', e => { if (open && !open.list.contains(e.target)) close(); }, true);
    A.closeDropdown = close;
  })();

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
    arrowRight: 'M5 12h14M13 6l6 6-6 6',
    user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
    users: 'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
    split: 'M16 3h5v5M8 3H3v5M21 3l-7 7M3 3l7 7M12 22v-8',
    brush: 'M9.06 11.9l8.07-8.06a2.85 2.85 0 1 1 4.03 4.03l-8.06 8.08M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 0 0-3-3.02z',
    percent: 'M19 5L5 19M6.5 4.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM17.5 15.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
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
  /* Styles: 'pro' precise and quick, 'normal' gentle, 'liquid' a little fuller, 'aesthetic' slow fades with
   * figures shown as they are (no counting up), 'still' nothing moves. */
  const FX = { pro: { count: 520, rows: 18 }, normal: { count: 650, rows: ROWS }, liquid: { count: 700, rows: ROWS }, aesthetic: { count: 0, rows: ROWS } };
  A.reveal = function (root) {
    const fx = FX[A.lookState && A.lookState.fx];
    if (!root || !fx) return;
    // On a phone, like iPhone's own apps: figures and rows are simply there (no counting up, no rows rising one by
    // one, which reads as a web page loading); only charts draw themselves in.
    if (A.phone && A.phone()) {
      root.querySelectorAll('.chart-card').forEach(c => { c.classList.remove('rv-chart'); void c.offsetWidth; c.classList.add('rv-chart'); });
      root.querySelectorAll('.bars .bar').forEach((b, n) => { b.classList.add('rv-bar'); b.style.setProperty('--i', n); });
      return;
    }
    let i = 0;
    root.querySelectorAll('table.t tr').forEach(tr => {
      if (tr.querySelector('th') || i >= fx.rows) return;
      tr.classList.add('rv'); tr.style.setProperty('--i', i++);
    });
    root.querySelectorAll('.kpi').forEach((k, n) => { k.classList.remove('rv-kpi'); void k.offsetWidth; k.classList.add('rv-kpi'); k.style.setProperty('--i', n); });
    if (fx.count) root.querySelectorAll('.kpi .v').forEach(v => countUp(v, fx.count));
    root.querySelectorAll('.chart-card').forEach(c => { c.classList.remove('rv-chart'); void c.offsetWidth; c.classList.add('rv-chart'); });
    root.querySelectorAll('.bars .bar').forEach((b, n) => { b.classList.add('rv-bar'); b.style.setProperty('--i', n); });
  };
})();
