/* Liquid HQ phone app.
 * The link from Liquid on the computer (Settings, HQ) carries, after the #, the company's id, its key and
 * this phone's token. The part after # is never sent to any server. The phone fetches the locked updates
 * of every shop computer, opens them here with the key, and shows every branch live. An approval is
 * locked the same way and left for the computer that holds the request; it carries it out within a minute. */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const app = $('#app');
  const REFRESH_MS = 20000;
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ICON = {
    today: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h4l3-8 4 16 3-8h4"/></svg>',
    ok: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6l8-3z"/><path d="M8.5 12l2.5 2.5 4.5-5"/></svg>',
    stock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/></svg>',
    sales: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3z"/><path d="M9 8h6M9 12h6"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 1 1-2.3-5.7"/><path d="M20 4v5h-5"/></svg>'
  };

  /* ---------- the link ---------- */
  function b64uBytes(s) {
    const t = String(s).replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(t + '==='.slice((t.length + 3) % 4));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function bytesB64u(b) { let s = ''; b.forEach(x => { s += String.fromCharCode(x); }); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function readLink() {
    const m = /[#&]p=([A-Za-z0-9_-]+)/.exec(location.hash || '');
    if (m) {
      try {
        const p = JSON.parse(new TextDecoder().decode(b64uBytes(m[1])));
        if (/^[a-f0-9]{32}$/.test(p.c) && p.k && p.t) { localStorage.setItem('lqhq', JSON.stringify(p)); return p; }
      } catch (e) { /* fall through */ }
    }
    try { const p = JSON.parse(localStorage.getItem('lqhq') || 'null'); if (p && p.c && p.k && p.t) return p; } catch (e) { /* none */ }
    return null;
  }
  const link = readLink();
  let key = null;

  /* ---------- locked updates ---------- */
  const enc = new TextEncoder();
  async function getKey() {
    if (!key) key = await crypto.subtle.importKey('raw', b64uBytes(link.k), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    return key;
  }
  async function unseal(aad, text) {
    const b = b64uBytes(text);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12), additionalData: enc.encode(aad) }, await getKey(), b.slice(12));
    return JSON.parse(new TextDecoder().decode(plain));
  }
  async function seal(aad, value) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, await getKey(), enc.encode(JSON.stringify(value))));
    const all = new Uint8Array(12 + ct.length); all.set(iv); all.set(ct, 12);
    return bytesB64u(all);
  }
  async function api(method, path, body) {
    const r = await fetch('/api/c/' + link.c + path, { method, headers: { Authorization: 'Bearer ' + link.t }, body: body || undefined, cache: 'no-store' });
    if (r.status === 401) { const e = new Error('replaced'); e.code = 401; throw e; }
    if (!r.ok) throw new Error('HQ answered ' + r.status);
    return r.json();
  }

  /* ---------- state ---------- */
  const S = { tab: 'today', branch: null, updates: [], serverNow: Date.now(), clockGap: 0, error: null, loading: false, loadedOnce: false, stockBranch: null, salesBranch: null, notes: {} };
  let sent = {};
  try { sent = JSON.parse(localStorage.getItem('lqhq-sent') || '{}'); } catch (e) { sent = {}; }
  const saveSent = () => localStorage.setItem('lqhq-sent', JSON.stringify(sent));

  async function load(manual) {
    if (S.loading) return;
    S.loading = true;
    const rf = $('.rf'); if (manual && rf) { rf.classList.remove('spin'); void rf.offsetWidth; rf.classList.add('spin'); }
    try {
      const x = await api('GET', '/snaps');
      S.clockGap = Date.now() - x.now;
      const out = [];
      for (const s of x.snaps) {
        try { const u = await unseal('lq-hq1|' + link.c + '|snap|' + s.device, s.body); u._received = s.at; out.push(u); }
        catch (e) { /* not ours or damaged: skipped */ }
      }
      S.updates = out; S.error = null;
      // Results of approvals made here come back in the computer's next update.
      out.forEach(u => (u.decisions || []).forEach(d => {
        if (d.id && sent[d.requestId] && sent[d.requestId].id === d.id && !sent[d.requestId].done) {
          sent[d.requestId].done = true; sent[d.requestId].result = d.text; sent[d.requestId].ok = d.ok; toast(d.text); saveSent();
        }
      }));
    } catch (e) {
      S.error = e.code === 401 ? 'replaced' : 'offline';
    }
    S.loading = false; S.loadedOnce = true;
    render();
  }

  /* ---------- what to show: one computer per branch ---------- */
  const ageMin = u => (Date.now() - S.clockGap - u._received) / 60000;
  function liveClass(u) { if (!u) return 'off'; const a = ageMin(u); return a < 3 ? 'on' : a < 15 ? 'late' : 'off'; }
  function ago(ms) {
    const m = Math.max(0, Math.round((Date.now() - S.clockGap - ms) / 60000));
    if (m < 1) return 'just now'; if (m < 60) return m + ' min ago';
    const h = Math.round(m / 60); if (h < 24) return h + (h === 1 ? ' hour ago' : ' hours ago');
    const d = Math.round(h / 24); return d + (d === 1 ? ' day ago' : ' days ago');
  }
  /* When two computers hold the same branch, the one with its newest sale (then the freshest) is used. */
  function branches() {
    const by = {};
    S.updates.forEach(u => (u.branches || []).forEach(b => {
      const cur = by[b.name];
      const score = [b.lastSaleAt || '', u._received];
      if (!cur || score[0] > cur.score[0] || (score[0] === cur.score[0] && score[1] > cur.score[1])) by[b.name] = { name: b.name, u, score };
    }));
    return Object.values(by).sort((a, b) => a.name.localeCompare(b.name)).map(x => Object.assign(x, { day: (x.u.today.branches || []).find(d => d.branch === x.name) || null }));
  }
  function requests() {
    const seen = {}, out = [];
    S.updates.slice().sort((a, b) => b._received - a._received).forEach(u => (u.requests || []).forEach(r => { if (!seen[r.id]) { seen[r.id] = 1; out.push(Object.assign({ _u: u }, r)); } }));
    return out.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  }
  function expensesAsked() {
    const seen = {}, out = [];
    S.updates.forEach(u => (u.expensesAsked || []).forEach(e => { const k = e.number + '|' + e.branch; if (!seen[k]) { seen[k] = 1; out.push(e); } }));
    return out;
  }
  function cur() { const u = S.updates[0]; return (u && u.currency) || 'KSh'; }
  function money(c) {
    const n = (c || 0) / 100, neg = n < 0, a = Math.abs(n);
    const s = a.toLocaleString('en-KE', { minimumFractionDigits: a % 1 ? 2 : 0, maximumFractionDigits: 2 });
    return (neg ? '-' : '') + cur() + ' ' + s;
  }
  const qty = q => (Math.round(q * 1000) / 1000).toLocaleString('en-KE');
  const time = iso => { try { return new Date(iso).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; } };
  const METHOD = { cash: 'Cash', mpesa: 'M-Pesa', card: 'Card', bank: 'Bank', credit: 'Credit', cheque: 'Cheque', other: 'Other' };
  const KIND = { adjust: 'Stock count', transfer: 'Transfer', void: 'Void a sale', 'return': 'Return' };

  /* ---------- screens ---------- */
  function top() {
    const name = (S.updates[0] && S.updates[0].company) || link.n || 'Liquid HQ';
    const fresh = S.updates.length ? Math.min.apply(null, S.updates.map(ageMin)) : null;
    const state = S.error === 'offline' ? '<span class="dot off"></span>No connection. Showing the last update.' :
      !S.updates.length ? '<span class="dot off"></span>' + (S.loadedOnce ? 'No computer has sent an update yet' : 'Opening...') :
      '<span class="dot ' + (fresh < 3 ? 'on' : fresh < 15 ? 'late' : 'off') + '"></span>' + (fresh < 3 ? 'Live' : 'Last update ' + ago(Date.now() - S.clockGap - fresh * 60000));
    return '<header class="top"><img src="apple-touch-icon.png" alt=""><div class="t"><div class="co">' + esc(name) + '</div><div class="live">' + state + '</div></div>' +
      '<button class="rf" id="rf" aria-label="Refresh">' + ICON.refresh + '</button></header>';
  }
  function tabs() {
    const n = requests().filter(r => !(sent[r.id] && !sent[r.id].done)).length;
    const t = (k, label) => '<button data-tab="' + k + '" class="' + (S.tab === k && !S.branch ? 'on' : '') + '">' + ICON[k === 'approvals' ? 'ok' : k] + label + (k === 'approvals' && n ? '<span class="badge">' + n + '</span>' : '') + '</button>';
    return '<nav class="tabs">' + t('today', 'Today') + t('approvals', 'Approvals') + t('stock', 'Stock') + t('sales', 'Sales') + '</nav>';
  }
  function bars(cents, days) {
    const max = Math.max.apply(null, cents.concat([1]));
    return '<div class="bars">' + cents.map((c, i) => '<i class="' + (c ? (i === cents.length - 1 ? 't' : '') : 'z') + '" style="height:' + Math.max(3, Math.round(c / max * 100)) + '%;animation-delay:' + (i * 25) + 'ms"></i>').join('') + '</div>' +
      '<div class="bar-l"><span>' + esc((days[0] || '').slice(5)) + '</span><span>Today</span></div>';
  }
  function viewToday() {
    const bs = branches();
    if (!bs.length) return emptyState();
    const tot = bs.reduce((t, b) => { const d = b.day; if (d) { t.cents += d.totalCents; t.sales += d.sales; t.profit += (d.split && d.split.profitCents) || 0; t.exp += d.expensesCents || 0; } return t; }, { cents: 0, sales: 0, profit: 0, exp: 0 });
    const asked = expensesAsked();
    let h = '<div class="card hero"><div class="eyebrow">Today, all branches</div><div class="big num">' + esc(money(tot.cents)) + '</div>' +
      '<div class="muted small">' + tot.sales + (tot.sales === 1 ? ' sale' : ' sales') + '</div>' +
      '<div class="grid2"><div class="stat"><div class="k">Profit before expenses</div><div class="v num good">' + esc(money(tot.profit)) + '</div></div>' +
      '<div class="stat"><div class="k">Expenses paid</div><div class="v num">' + esc(money(tot.exp)) + '</div></div></div></div>';
    const reqs = requests().filter(r => !(sent[r.id] && !sent[r.id].done)).length;
    if (reqs || asked.length) h += '<div class="card row sp br" data-tab="approvals"><div><h3>Waiting for you</h3><div class="small muted">' +
      [reqs ? reqs + (reqs === 1 ? ' request' : ' requests') : '', asked.length ? asked.length + (asked.length === 1 ? ' expense to pay' : ' expenses to pay') : ''].filter(Boolean).join(' and ') + '</div></div><span class="tag low">Open</span></div>';
    h += '<h2>Branches</h2>';
    bs.forEach(b => {
      const d = b.day || { totalCents: 0, sales: 0, byMethod: {} };
      const daily = (b.u.daily || []).find(x => x.branch === b.name);
      const meth = Object.keys(d.byMethod || {}).filter(k => d.byMethod[k]).map(k => '<span class="chip">' + esc(METHOD[k] || k) + '<b class="num">' + esc(money(d.byMethod[k])) + '</b></span>').join('');
      const shift = (b.u.shifts || []).find(z => z.branch === b.name);
      h += '<div class="card br" data-branch="' + esc(b.name) + '"><div class="row sp"><div><div class="nm">' + esc(b.name) + '</div>' +
        '<div class="seen"><span class="dot ' + liveClass(b.u) + '"></span>' + esc(b.u.deviceName || 'Computer') + ', ' + esc(ago(b.u._received)) + '</div></div>' +
        '<div style="text-align:right"><div class="amt num">' + esc(money(d.totalCents)) + '</div><div class="small muted">' + d.sales + (d.sales === 1 ? ' sale' : ' sales') + '</div></div></div>' +
        (meth ? '<div class="chips">' + meth + '</div>' : '') +
        (shift ? '<div class="small muted" style="margin-top:8px">Shift open by ' + esc(shift.by || '?') + ' since ' + esc(time(shift.since)) + '</div>' : '') +
        (daily ? bars(daily.cents, b.u.days || []) : '') + '</div>';
    });
    return h;
  }
  function viewBranch(name) {
    const b = branches().find(x => x.name === name);
    if (!b) { S.branch = null; return viewToday(); }
    const d = b.day || { totalCents: 0, sales: 0, byMethod: {}, expenses: [], credit: [], split: {} };
    const sales = (b.u.sales || []).filter(s => s.branch === name);
    const low = (b.u.low || []).filter(l => l.branch === name);
    const sp = d.split || {};
    let h = '<button class="back" id="back">&#8249; All branches</button>' +
      '<div class="card hero"><div class="eyebrow">' + esc(name) + ' today</div><div class="big num">' + esc(money(d.totalCents)) + '</div>' +
      '<div class="small muted"><span class="dot ' + liveClass(b.u) + '" style="display:inline-block;margin-right:6px"></span>' + esc(b.u.deviceName || 'Computer') + ', updated ' + esc(ago(b.u._received)) + '</div>' +
      '<div class="grid2"><div class="stat"><div class="k">Cost of goods sold</div><div class="v num">' + esc(money(sp.goodsCents)) + '</div></div>' +
      '<div class="stat"><div class="k">Profit before expenses</div><div class="v num good">' + esc(money(sp.profitCents)) + '</div></div>' +
      (b.u.vat ? '<div class="stat"><div class="k">VAT</div><div class="v num">' + esc(money(sp.vatCents)) + '</div></div>' : '') +
      '<div class="stat"><div class="k">Cash to bank</div><div class="v num">' + esc(money(d.cashToBankCents)) + '</div></div>' +
      '<div class="stat"><div class="k">Stock value</div><div class="v num">' + esc(money((b.u.stockValueCents || {})[name])) + '</div></div></div></div>';
    const meth = Object.keys(d.byMethod || {}).filter(k => d.byMethod[k]);
    if (meth.length) h += '<div class="card"><h3>How customers paid</h3><ul class="list" style="margin-top:6px">' + meth.map(k => '<li><div class="m"><b>' + esc(METHOD[k] || k) + '</b></div><div class="r">' + esc(money(d.byMethod[k])) + '</div></li>').join('') + '</ul></div>';
    if ((d.credit || []).length) h += '<div class="card"><h3>Not paid yet (credit)</h3><ul class="list" style="margin-top:6px">' + d.credit.map(c => '<li><div class="m"><b>' + esc(c.who) + '</b></div><div class="r">' + esc(money(c.cents)) + '</div></li>').join('') + '</ul></div>';
    if ((d.expenses || []).length) h += '<div class="card"><h3>Expenses paid today</h3><ul class="list" style="margin-top:6px">' + d.expenses.map(e => '<li><div class="m"><b>' + esc(e.category) + (e.payee ? ', ' + esc(e.payee) : '') + '</b><span>' + esc(METHOD[e.method] || e.method || '') + (e.site ? ' · ' + esc(e.site) : '') + '</span></div><div class="r">' + esc(money(e.amount_cents)) + '</div></li>').join('') + '</ul></div>';
    h += '<div class="card"><h3>Sales today</h3>' + (sales.length ? '<ul class="list" style="margin-top:6px">' + sales.slice(0, 40).map(saleRow).join('') + '</ul>' : '<p class="muted small">No sales yet today.</p>') + '</div>';
    h += '<div class="card"><h3>Low or out of stock</h3>' + (low.length ? '<ul class="list" style="margin-top:6px">' + low.slice(0, 40).map(lowRow).join('') + '</ul>' : '<p class="muted small">Nothing is low.</p>') + '</div>';
    return h;
  }
  const saleRow = s => '<li><div class="m"><b>' + esc(s.number) + '</b><span>' + esc(time(s.at)) + ' · ' + esc(s.cashier || '') + ' · ' + esc(METHOD[s.payment] || s.payment) + '</span></div>' +
    (s.status === 'complete' ? '<div class="r">' + esc(money(s.cents)) + '</div>' : '<span class="tag out">' + esc(s.status === 'void' ? 'Voided' : s.status) + '</span>') + '</li>';
  const lowRow = l => '<li><div class="m"><b>' + esc(l.name) + '</b><span>' + esc(l.code) + (l.level ? ' · reorder at ' + esc(qty(l.level)) : '') + '</span></div><span class="tag ' + (l.qty <= 0 ? 'out' : 'low') + '">' + (l.qty <= 0 ? 'Out' : esc(qty(l.qty)) + ' ' + esc(l.unit || '')) + '</span></li>';

  function reqLines(r) {
    const ls = (r.lines || []).map(l => {
      if (r.kind === 'adjust') return '<div><span>' + esc(l.name) + '</span><span class="num">' + esc(qty(l.from)) + ' &rarr; <b>' + esc(qty(l.to)) + '</b></span></div>';
      if (r.kind === 'transfer') return '<div><span>' + esc(l.name) + '</span><span class="num"><b>' + esc(qty(l.qty)) + '</b> ' + esc(l.unit) + '</span></div>';
      if (r.kind === 'void') return '<div><span>Sale ' + esc(l.name) + '</span><span class="num"><b>' + esc(money(l.totalCents)) + '</b></span></div>';
      return '<div><span>' + esc(l.name) + ' &times; ' + esc(qty(l.qty)) + '</span><span class="num">' + esc(money(l.refundCents)) + ' back</span></div>';
    }).join('');
    return '<div class="lines">' + ls + (r.more ? '<div class="faint">and ' + r.more + ' more</div>' : '') + '</div>';
  }
  function viewApprovals() {
    const rs = requests();
    const asked = expensesAsked();
    let h = '<h2>Approvals</h2>';
    if (!rs.length) h += '<div class="card empty">' + ICON.ok + '<div>Nothing is waiting for your approval.</div></div>';
    rs.forEach(r => {
      const s = sent[r.id];
      h += '<div class="card req"><div class="row sp"><h3>' + esc(KIND[r.kind] || r.kind) + ' ' + esc(r.number) + '</h3><span class="tag">' + esc(r.branch) + (r.toBranch ? ' &rarr; ' + esc(r.toBranch) : '') + '</span></div>' +
        '<div class="small muted" style="margin-top:4px">Asked by ' + esc(r.by || '?') + ', ' + esc(time(r.at)) + (r.reason ? ': ' + esc(r.reason) : '') + '</div>' + reqLines(r) +
        (s && !s.done ? '<div class="sent">' + (s.approve ? 'Approved' : 'Rejected') + ' here. ' + esc(r._u.deviceName || 'The computer') + ' carries it out on its next check, within a minute.</div>' :
          '<textarea placeholder="Note (optional)" data-note="' + esc(r.id) + '">' + esc(S.notes[r.id] || '') + '</textarea><div class="acts"><button class="btn no" data-decide="0" data-id="' + esc(r.id) + '">Reject</button><button class="btn ok" data-decide="1" data-id="' + esc(r.id) + '">Approve</button></div>') + '</div>';
    });
    if (asked.length) {
      h += '<h2>Expenses asked for</h2><div class="card"><p class="small muted" style="margin:0 0 4px">Pay these on the computer (Expenses), so the M-Pesa code is recorded.</p><ul class="list">' +
        asked.map(e => '<li><div class="m"><b>' + esc(e.category) + (e.payee ? ', ' + esc(e.payee) : '') + '</b><span>' + esc(e.branch) + ' · asked by ' + esc(e.by || '?') + (e.site ? ' · ' + esc(e.site) : '') + '</span></div><div class="r">' + esc(money(e.cents)) + '</div></li>').join('') + '</ul></div>';
    }
    const done = Object.keys(sent).filter(k => sent[k].done).sort((a, b) => (sent[b].at || 0) - (sent[a].at || 0)).slice(0, 8);
    if (done.length) h += '<h2>Done from this phone</h2><div class="card"><ul class="list">' + done.map(k => '<li><div class="m"><b class="' + (sent[k].ok ? '' : 'bad') + '">' + esc(sent[k].result || '') + '</b><span>' + esc(new Date(sent[k].at).toLocaleString('en-KE')) + '</span></div></li>').join('') + '</ul></div>';
    return h;
  }
  function seg(key, names) {
    if (!S[key] || names.indexOf(S[key]) < 0) S[key] = names[0];
    return '<div class="seg">' + names.map(n => '<button data-seg="' + key + '" data-v="' + esc(n) + '" class="' + (S[key] === n ? 'on' : '') + '">' + esc(n) + '</button>').join('') + '</div>';
  }
  function viewStock() {
    const bs = branches();
    if (!bs.length) return emptyState();
    let h = '<h2>Stock</h2>' + seg('stockBranch', bs.map(b => b.name));
    const b = bs.find(x => x.name === S.stockBranch);
    const low = (b.u.low || []).filter(l => l.branch === b.name);
    h += '<div class="card hero"><div class="eyebrow">Stock value at buying price</div><div class="big num">' + esc(money((b.u.stockValueCents || {})[b.name])) + '</div>' +
      '<div class="small muted">' + low.filter(l => l.qty <= 0).length + ' out, ' + low.filter(l => l.qty > 0).length + ' low, of ' + (b.u.productCount || 0) + ' products</div></div>';
    h += '<div class="card">' + (low.length ? '<ul class="list">' + low.map(lowRow).join('') + '</ul>' : '<p class="muted small" style="margin:0">Nothing is low or out.</p>') + '</div>';
    return h;
  }
  function viewSales() {
    const bs = branches();
    if (!bs.length) return emptyState();
    let h = '<h2>Sales today</h2>' + seg('salesBranch', bs.map(b => b.name));
    const b = bs.find(x => x.name === S.salesBranch);
    const sales = (b.u.sales || []).filter(s => s.branch === b.name);
    h += '<div class="card">' + (sales.length ? '<ul class="list">' + sales.map(saleRow).join('') + '</ul>' : '<p class="muted small" style="margin:0">No sales yet today.</p>') + '</div>';
    return h;
  }
  function emptyState() {
    return '<div class="card empty">' + ICON.today + '<div>' + (S.loadedOnce ? 'No shop computer has sent an update yet. In Liquid on a computer, open Settings, HQ, and link it.' : 'Opening...') + '</div></div>';
  }
  function welcome() {
    app.innerHTML = '<div class="welcome"><img src="apple-touch-icon.png" alt=""><h1>Liquid HQ</h1><p class="muted">Every branch, live, on your phone.</p>' +
      '<ol><li>On the shop computer, open Liquid, then <b>Settings</b>, <b>HQ</b>.</li><li>Scan the phone code with this phone\'s Camera and open the link.</li><li>On iPhone, tap <b>Share</b>, then <b>Add to Home Screen</b>.</li></ol></div>';
  }

  function render(force) {
    if (!link) return welcome();
    // Never redraw under someone typing a note: the keyboard would close. The next refresh catches up.
    if (!force && document.activeElement && document.activeElement.tagName === 'TEXTAREA') return;
    const y = window.scrollY;
    let body;
    if (S.error === 'replaced') body = '<div class="note">This phone link was replaced on the shop computer. Scan the new code there: Liquid, Settings, HQ.</div>';
    else if (S.branch) body = viewBranch(S.branch);
    else body = ({ today: viewToday, approvals: viewApprovals, stock: viewStock, sales: viewSales }[S.tab] || viewToday)();
    // Keep a half-typed note while the screen refreshes.
    document.querySelectorAll('[data-note]').forEach(t => { S.notes[t.dataset.note] = t.value; });
    app.innerHTML = top() + '<main>' + body + '</main>' + tabs();
    window.scrollTo(0, y);
  }

  let toastT = null;
  function toast(text) {
    const old = $('.toast'); if (old) old.remove();
    const t = document.createElement('div'); t.className = 'toast'; t.textContent = text; document.body.appendChild(t);
    clearTimeout(toastT); toastT = setTimeout(() => t.remove(), 3200);
  }

  async function decide(id, approve, btn) {
    const r = requests().find(x => x.id === id);
    if (!r) return;
    const box = document.querySelector('[data-note="' + CSS.escape(id) + '"]');
    const note = (box && box.value || '').slice(0, 250);
    document.querySelectorAll('[data-id="' + CSS.escape(id) + '"]').forEach(b => { b.disabled = true; });
    const msgId = bytesB64u(crypto.getRandomValues(new Uint8Array(9)));
    try {
      const body = await seal('lq-hq1|' + link.c + '|msg|' + r._u.device, { t: 'decide', id: msgId, requestId: id, approve: !!approve, note });
      await api('POST', '/inbox/' + r._u.device, body);
      sent[id] = { id: msgId, approve: !!approve, at: Date.now(), done: false }; saveSent();
      delete S.notes[id];
      toast(approve ? 'Approved. The computer carries it out within a minute.' : 'Rejected.');
    } catch (e) {
      toast(e.code === 401 ? 'This phone link was replaced.' : 'Not sent: no connection. Try again.');
    }
    render(true);
    if (btn) btn.blur();
  }

  app.addEventListener('click', e => {
    const t = e.target.closest('button, [data-branch], [data-tab]');
    if (!t) return;
    if (t.id === 'rf') return load(true);
    if (t.id === 'back') { S.branch = null; render(true); window.scrollTo(0, 0); return; }
    if (t.dataset.decide) return decide(t.dataset.id, t.dataset.decide === '1', t);
    if (t.dataset.seg) { S[t.dataset.seg] = t.dataset.v; render(true); return; }
    if (t.dataset.branch) { S.branch = t.dataset.branch; render(true); window.scrollTo(0, 0); return; }
    if (t.dataset.tab) { S.tab = t.dataset.tab; S.branch = null; render(true); window.scrollTo(0, 0); }
  });

  // Old "done" results are forgotten after a week.
  Object.keys(sent).forEach(k => { if (Date.now() - (sent[k].at || 0) > 7 * 86400000) delete sent[k]; }); saveSent();
  render();
  if (link) {
    load();
    setInterval(() => { if (document.visibilityState === 'visible') load(); }, REFRESH_MS);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') load(); });
    setInterval(() => { if (document.visibilityState === 'visible' && !S.loading) render(); }, 30000);
  }
})();
