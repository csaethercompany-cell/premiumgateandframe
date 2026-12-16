/* First-run setup: one question per screen, like starting a game. Every answer can be changed later in Settings. */
(function () {
  const A = window.A;

  A.FEATURES = {
    batches: { t: 'Stock batches', d: 'Each delivery keeps its own buying price and date. Sales use the oldest stock first.' },
    units: { t: 'Units of measure', d: 'Sell by pieces, metres, kilos or litres, including part units like 2.5 m.' },
    purchase_orders: { t: 'Purchase orders', d: 'Order from suppliers and receive deliveries in full or in parts.' },
    transfers: { t: 'Branch transfers', d: 'Send stock between branches. The receiving branch confirms what arrived.' },
    credit_customers: { t: 'Credit customers', d: 'Record sales on credit with the customer name.' },
    barcodes: { t: 'Barcode scanning', d: 'Scan a product barcode to add it to the sale.' },
    receipt_printer: { t: 'Receipt printer', d: 'Print receipts in your own design on 58 mm or 80 mm paper.' },
    mpesa: { t: 'M-Pesa payment prompt', d: 'Send the payment request to the customer’s phone.', later: true },
    tables: { t: 'Tables and open orders', d: 'Keep orders open per table.', later: true },
    kitchen_tickets: { t: 'Kitchen tickets', d: 'Print orders for the kitchen.', later: true },
    menu_options: { t: 'Menu options', d: 'Sizes, extras and choices on menu items.', later: true },
    tips: { t: 'Tips', d: 'Record tips for staff.', later: true },
    tabs: { t: 'Open tabs', d: 'Keep a running bill per customer.', later: true },
    bottles_and_tots: { t: 'Bottles and tots', d: 'Sell a bottle whole or by the tot from one stock item.', later: true },
    happy_hour: { t: 'Happy-hour prices', d: 'Lower prices at set times.', later: true },
    expiry_dates: { t: 'Expiry dates', d: 'Record an expiry date with each delivery. The one expiring first sells first; expired stock cannot be sold.' },
    expiry_warnings: { t: 'Expiry report', d: 'See what has expired or expires in the next 90 days, in Reports.' },
    services: { t: 'Services', d: 'Sell services with the staff member who did them.', later: true },
    appointments: { t: 'Appointments', d: 'Book customers in.', later: true }
  };
  const TYPE_ICON = { hardware: 'wrench', shop: 'sell', restaurant: 'utensils', bar: 'glass', pharmacy: 'pill', salon: 'scissors', other: 'products' };
  /* The seven looks (Design Law), chosen at the very start. Each type of business gets a suggestion; Liquid is the default. */
  const STYLES = [
    ['flow', 'Liquid', 'The full show', 'Glass, light and a wave that reacts. Takes your company colours. For any business that wants a show.'],
    ['normal', 'Normal', 'Friendly', 'Cream paper, rounded cards, one warm colour. For shops, hardware, pharmacies and everyday trade.'],
    ['executive', 'Executive', 'Serious', 'Black, hairlines, one very large number. For banks, boardrooms, industry and large companies.'],
    ['professional', 'Professional', 'Exact', 'A dense table with the receipt and keypad on screen. For offices, stores, finance and accountants.'],
    ['functional', 'Functional', 'Fast', 'Twelve huge buttons, thick borders, nothing small. For kiosks, fast food, bars and busy counters.'],
    ['aesthetic', 'Aesthetic', 'Refined', 'A menu in a good restaurant: a fine serif and dotted leaders. For restaurants, cafes, fashion and salons.'],
    ['liquid', 'Glass Effect', 'Glass', 'The glass box look Liquid had before, kept as it was. For clubs, lounges and fashion.']
  ];
  const SUGGEST = { hardware: 'normal', pharmacy: 'normal', shop: 'normal', restaurant: 'aesthetic', other: 'flow', bar: 'functional', salon: 'aesthetic' };
  /* A small drawing of the till in each look. Drawn with its own colours, so all of them show side by side. */
  function stylePreview(k) {
    return '<div class="lkp lkp-' + k + '" aria-hidden="true"><div class="lkp-side"><i></i><i class="on"></i><i></i><i></i></div><div class="lkp-main">' +
      '<div class="lkp-title">Sell</div><div class="lkp-tiles">' + '<div class="lkp-tile"><b></b><s></s></div>'.repeat(6) + '</div></div>' +
      '<div class="lkp-cart"><div class="lkp-tl">Total</div><div class="lkp-amt">KSh 2,450</div><div class="lkp-pay">' + (k === 'flow' ? 'Slide to pay' : k === 'executive' ? 'Hold to charge' : k === 'functional' ? 'PAY' : 'Complete sale') + '</div></div></div>';
  }

  const PALETTES = [['#1B1C1E', '#A8A9AD'], ['#1E2A3B', '#B08D57'], ['#0f766e', '#f59e0b'], ['#1d4ed8', '#f97316'], ['#7c3aed', '#22c55e'], ['#b91c1c', '#facc15'], ['#0f172a', '#38bdf8'], ['#166534', '#eab308'], ['#9d174d', '#fb7185'], ['#334155', '#f59e0b']];

  A.startSetup = function (settings, onDone) {
    const types = settings.businessTypes;
    const st = {
      step: 0, name: '', tagline: '', logo: '', logoInfo: null, suggested: [],
      look: { primary: '#1B1C1E', accent: '#A8A9AD', theme: 'light', mode: 'flow' },
      type: 'hardware', features: types.hardware.features.slice(),
      owner: { name: '', pin: '', pin2: '', email: '' }, branches: [''], kraPin: '', vat: false,
      printer: '', width: 80, created: false
    };
    const STEPS = ['welcome', 'name', 'type', 'style', 'look', 'features', 'owner', 'printer', 'products'];
    const root = document.getElementById('root');

    function preview() {
      return '<div class="preview"><div class="blob"></div>' +
        '<div style="color:#fff;opacity:.8;font-weight:600;position:relative">Live preview</div>' +
        '<div class="mini"><div class="bar">' + (st.logo ? A.liquidCo(30, { settings: { company: { name: st.name, logo: st.logo, logoInfo: st.logoInfo } }, primary: st.look.primary }) : A.liquid(26)) +
        '<span>' + A.esc(st.name || 'Your business') + '</span></div>' +
        '<div class="body">' + '<div></div>'.repeat(6) + '</div><div class="pay">Pay KSh 2,450</div></div>' +
        '<div style="color:#fff;position:relative;font-size:14px;opacity:.85">' + A.esc(st.tagline || 'Everything here changes as you choose.') + '</div></div>';
    }

    function render() {
      A.applyLook(st.look);
      const key = STEPS[st.step];
      const pct = Math.round(st.step / (STEPS.length - 1) * 100);
      root.innerHTML = '<div class="wizard"><div class="pane">' +
        '<div class="row">' + A.liquid(28) + '<b>Liquid</b><span class="grow"></span><span class="muted small">Step ' + (st.step + 1) + ' of ' + STEPS.length + '</span></div>' +
        '<div class="progress"><i style="width:' + Math.max(4, pct) + '%"></i></div>' +
        '<div class="step enter">' + body(key) + '</div>' +
        '<div class="nav">' + nav(key) + '</div></div>' + preview() + '</div>';
      bind(key);
    }

    /* A new computer for a branch of a business that is already on the cloud. */
    function joinBusiness() {
      const m = A.modal('<div class="mh"><h2>Join your business</h2><button class="icon-btn" data-close>' + A.icon('close') + '</button></div>' +
        '<p class="muted">The owner makes a join code for this branch: on the owner website, or on a linked computer in Settings, Cloud.</p>' +
        '<label class="field"><span>Cloud address</span><input id="j-url" type="text" value="http://127.0.0.1:8787"></label>' +
        '<label class="field"><span>Join code</span><input id="j-code" type="text" class="code-big" maxlength="9" placeholder="XXXX-XXXX" autocomplete="off"></label>' +
        '<label class="field"><span>Name for this computer (optional)</span><input id="j-name" type="text" maxlength="60" placeholder="e.g. Kariobangi till"></label>' +
        '<div class="row end"><button class="btn" data-close>Cancel</button><button class="btn primary" data-go>Join</button></div>');
      const go = m.querySelector('[data-go]');
      go.onclick = async () => {
        go.disabled = true; go.textContent = 'Joining, copying your business…';
        const r = await A.try('cloudJoin', { cloudUrl: A.$('#j-url').value, code: A.$('#j-code').value, deviceName: A.$('#j-name').value });
        go.disabled = false; go.textContent = 'Join';
        if (r) { A.closeModal(); A.toast('Joined as ' + r.branchName + '. Sign in with your usual PIN.', 'ok'); A.restart(); }
      };
    }

    function nav(key) {
      const back = st.step > 0 && !st.created ? '<button class="btn" data-back>Back</button>' : '';
      if (key === 'welcome') return '<button class="btn ghost" data-join>Already using Liquid at another branch? Join with a code</button><span class="grow"></span><button class="btn primary big" data-next>Let’s begin</button>';
      if (key === 'owner') return back + '<span class="grow"></span><button class="btn primary big" data-create>Create my business</button>';
      if (key === 'printer') return '<span class="grow"></span><button class="btn ghost" data-next>Skip for now</button><button class="btn primary big" data-next>Next</button>';
      if (key === 'products') return '<span class="grow"></span><button class="btn primary big" data-finish>Start selling</button>';
      return back + '<span class="grow"></span><button class="btn primary big" data-next>Next</button>';
    }

    function body(key) {
      if (key === 'welcome') return '<div style="margin-top:40px">' + A.liquid(84) + '<h1 style="margin-top:20px">Welcome to Liquid</h1>' +
        '<p class="lead">Let’s set up your business. It takes about five minutes, and you can change every answer later in Settings.</p></div>';
      if (key === 'name') return '<h1>What’s your business called?</h1><p class="lead">This name goes on your screens and receipts.</p>' +
        '<input id="nm" class="huge" type="text" maxlength="80" placeholder="e.g. Premium Gate & Frame" value="' + A.esc(st.name) + '" autofocus>' +
        '<label class="field" style="margin-top:18px"><span>Short line under the name (optional)</span><input id="tg" type="text" maxlength="120" placeholder="e.g. Gates, frames and hardware" value="' + A.esc(st.tagline) + '"></label>';
      if (key === 'look') return '<h1>Make it look like you</h1><p class="lead">Add your logo and Liquid picks colours from it. Or choose your own.</p>' +
        '<div class="dropzone' + (st.logo ? ' has-co' : '') + '" data-logo>' + (st.logo ? A.liquidCo(120, { settings: { company: { name: st.name, logo: st.logo, logoInfo: st.logoInfo } }, primary: st.look.primary }) + '<div class="small muted">Tap to choose another</div>' : A.icon('upload', 28) + '<div><b>Add your logo</b></div><div class="muted small">PNG with a see-through background, at least 500 pixels</div>') + '</div>' +
        (st.suggested.length ? '<p class="small muted" style="margin:14px 0 6px">Colours from your logo</p><div class="swatches">' + st.suggested.map(c => '<div class="swatch" data-sug="' + c + '" style="background:' + c + '" title="' + c + '"></div>').join('') + '</div>' : '') +
        '<p class="small muted" style="margin:14px 0 6px">Ready-made colour pairs</p><div class="swatches">' + PALETTES.map((p, i) => '<div class="swatch' + (p[0] === st.look.primary && p[1] === st.look.accent ? ' on' : '') + '" data-pal="' + i + '" style="background:linear-gradient(135deg,' + p[0] + ' 55%,' + p[1] + ' 55%)"></div>').join('') + '</div>' +
        '<div class="row" style="margin-top:16px"><label class="row small"><input type="color" id="c1" value="' + st.look.primary + '"> Main colour</label><label class="row small"><input type="color" id="c2" value="' + st.look.accent + '"> Highlight colour</label></div>' +
        '<div class="row" style="margin-top:16px"><div><div class="small muted">Theme</div><div class="seg" data-seg="theme">' + seg([['light', 'Light'], ['dark', 'Dark'], ['adaptable', 'Adaptable']], st.look.theme) + '</div></div></div>';
      if (key === 'style') {
        const sug = SUGGEST[st.type] || 'flow', typeName = (types[st.type] || {}).label || '';
        return '<h1>How should Liquid look?</h1><p class="lead">Choose the feel your customers and staff will see every day. You can change it any time in Design.</p>' +
          '<div class="styles">' + STYLES.map(x => '<button class="style-card' + (st.look.mode === x[0] ? ' on' : '') + '" data-style="' + x[0] + '">' + stylePreview(x[0]) +
            '<span class="st-top"><b>' + x[1] + '</b><span class="st-kind">' + x[2] + '</span></span>' +
            (x[0] === sug && x[0] !== 'flow' && typeName ? '<span class="st-sug" title="' + A.esc(typeName) + '">Suggested for your business</span>' : '') +
            '<span class="small muted">' + x[3] + '</span></button>').join('') + '</div>';
      }
      if (key === 'type') return '<h1>What kind of business is it?</h1><p class="lead">Liquid sets itself up with what this kind of business needs.</p><div class="types">' +
        Object.keys(types).map(k => '<button class="type' + (k === st.type ? ' on' : '') + (types[k].ready ? '' : ' locked') + '" data-type="' + k + '">' +
          (types[k].ready ? '' : '<span class="soon">Coming soon</span>') + '<div class="em">' + A.icon(TYPE_ICON[k] || 'products', 30) + '</div><div class="nm">' + A.esc(types[k].label) + '</div></button>').join('') + '</div>';
      if (key === 'features') {
        const shown = Object.keys(A.FEATURES).filter(f => !A.FEATURES[f].later || types[st.type].features.indexOf(f) >= 0 || f === 'mpesa');
        return '<h1>What do you want to start with?</h1><p class="lead">We ticked what a ' + A.esc(types[st.type].label.toLowerCase()) + ' usually needs. Untick anything you don’t.</p>' +
          shown.map(f => '<label class="feat"><input type="checkbox" data-feat="' + f + '"' + (st.features.indexOf(f) >= 0 ? ' checked' : '') + (A.FEATURES[f].later ? ' disabled' : '') + '><div><b>' + A.FEATURES[f].t + '</b>' +
            (A.FEATURES[f].later ? ' <span class="pill low" style="font-size:11px">Later update</span>' : '') + '<div class="d">' + A.FEATURES[f].d + '</div></div></label>').join('');
      }
      if (key === 'owner') return '<h1>You, and where you sell</h1><p class="lead">You are the owner. You’ll sign in with a PIN, like a phone.</p>' +
        '<div class="cols-2"><label class="field"><span>Your name</span><input id="on" type="text" maxlength="60" value="' + A.esc(st.owner.name) + '" autofocus></label>' +
        '<label class="field"><span>Email for approvals (optional)</span><input id="oe" type="email" value="' + A.esc(st.owner.email) + '"></label>' +
        '<label class="field"><span>Choose a PIN (4 to 8 digits)</span><input id="op" type="password" inputmode="numeric" maxlength="8" value="' + A.esc(st.owner.pin) + '"></label>' +
        '<label class="field"><span>Type the PIN again</span><input id="op2" type="password" inputmode="numeric" maxlength="8" value="' + A.esc(st.owner.pin2) + '"></label></div>' +
        '<div class="field"><span class="small muted" style="font-weight:600">Your shops or branches</span>' +
        st.branches.map((b, i) => '<div class="row" style="margin-top:6px"><input type="text" class="grow" data-br="' + i + '" maxlength="60" placeholder="e.g. Kamakis" value="' + A.esc(b) + '">' + (st.branches.length > 1 ? '<button class="icon-btn" data-rmbr="' + i + '">' + A.icon('close') + '</button>' : '') + '</div>').join('') +
        '<button class="btn ghost small" data-addbr style="margin-top:6px">' + A.icon('plus', 16) + ' Add another branch</button></div>' +
        '<div class="cols-2" style="margin-top:8px"><label class="field"><span>KRA PIN (optional)</span><input id="kp" type="text" maxlength="20" value="' + A.esc(st.kraPin) + '"></label>' +
        '<div class="field"><span class="small muted" style="font-weight:600">VAT</span><label class="switch" style="margin-top:8px"><input type="checkbox" id="vat"' + (st.vat ? ' checked' : '') + '><i></i> Registered for VAT</label></div></div>';
      if (key === 'printer') return '<h1>Your receipt printer</h1><p class="lead">Connect the printer and print a test receipt in your new design.</p>' +
        '<div class="field"><span class="small muted" style="font-weight:600">Paper width</span><div class="seg" data-seg="width" style="margin-top:6px">' + seg([['58', '58 mm'], ['80', '80 mm']], String(st.width)) + '</div></div>' +
        '<label class="field"><span>Printer</span><select id="pr"><option value="">Ask each time</option></select></label>' +
        '<button class="btn" data-test>' + A.icon('print') + ' Print a test receipt</button>';
      if (key === 'products') return '<h1>Your products</h1><p class="lead">Bring in your product list so nobody has to type it.</p>' +
        '<div class="stack"><button class="feat" data-imp="csv" style="width:100%;text-align:left">' + A.icon('upload', 22) + '<div><b>From a spreadsheet</b><div class="d">A CSV file with columns code, name, category, unit, price.</div></div></button>' +
        '<button class="feat" data-imp="zip" style="width:100%;text-align:left">' + A.icon('products', 22) + '<div><b>From an Liquid catalogue</b><div class="d">A catalogue zip exported from another Liquid shop. Brings products, prices and suppliers.</div></div></button>' +
        '<button class="feat" data-imp="json" style="width:100%;text-align:left">' + A.icon('box', 22) + '<div><b>From the earlier PGF POS</b><div class="d">The backup file downloaded from the first version. Brings products, prices and stock.</div></div></button>' +
        '<div class="muted small">Or skip this and add products later from the Products screen.</div><div id="impres"></div></div>';
      return '';
    }
    function seg(opts, cur) { return opts.map(o => '<button data-v="' + o[0] + '" class="' + (o[0] === cur ? 'on' : '') + '">' + o[1] + '</button>').join(''); }

    function save(key) {
      const v = id => (A.$('#' + id) || {}).value;
      if (key === 'name') { st.name = v('nm').trim(); st.tagline = v('tg').trim(); if (!st.name) { A.toast('Please type your business name.', 'err'); return false; } }
      if (key === 'owner') {
        st.owner = { name: v('on').trim(), email: v('oe').trim(), pin: v('op'), pin2: v('op2') };
        st.kraPin = v('kp').trim(); st.vat = A.$('#vat').checked;
        st.branches = A.$$('[data-br]').map(i => i.value.trim());
      }
      return true;
    }

    function setLogo(res) {
      st.logo = res.logo; st.logoInfo = res.info;
      st.suggested = res.info.colours.slice();
      st.look.primary = res.theme.primary; st.look.accent = res.theme.accent;
      A.applyLook(st.look);
      render();
      if (A.motion) setTimeout(() => A.motion.pour(), 200);
    }

    function bind(key) {
      const r = root;
      A.$$('[data-next]', r).forEach(b => b.onclick = () => { if (save(key)) { st.step++; render(); } });
      A.$$('[data-join]', r).forEach(b => b.onclick = joinBusiness);
      A.$$('[data-back]', r).forEach(b => b.onclick = () => { save(key); st.step--; render(); });
      if (key === 'name') {
        const nm = A.$('#nm'); nm.oninput = () => { st.name = nm.value; A.$('.mini .bar span').textContent = nm.value || 'Your business'; };
        nm.onkeydown = e => { if (e.key === 'Enter' && save(key)) { st.step++; render(); } };
      }
      if (key === 'look') {
        A.$('[data-logo]').onclick = async () => { const res = await A.uploadLogo(); if (res) setLogo(res); };
        A.$$('[data-sug]').forEach((s, i) => s.onclick = () => { if (i === 0 || !st.suggested[0]) st.look.primary = s.dataset.sug; else st.look.accent = s.dataset.sug; render(); });
        A.$$('[data-pal]').forEach(s => s.onclick = () => { const p = PALETTES[+s.dataset.pal]; st.look.primary = p[0]; st.look.accent = p[1]; render(); });
        A.$('#c1').oninput = e => { st.look.primary = e.target.value; A.applyLook(st.look); };
        A.$('#c2').oninput = e => { st.look.accent = e.target.value; A.applyLook(st.look); };
        A.$$('[data-seg] button').forEach(b => b.onclick = () => { st.look[b.parentNode.dataset.seg] = b.dataset.v; render(); });
      }
      if (key === 'style') {
        A.$$('[data-style]').forEach(b => b.onclick = () => { st.look.mode = b.dataset.style; render(); });
        A.$$('[data-seg] button').forEach(b => b.onclick = () => { st.look[b.parentNode.dataset.seg] = b.dataset.v; render(); });
      }
      if (key === 'type') A.$$('[data-type]').forEach(b => b.onclick = () => {
        if (!types[b.dataset.type].ready) { A.toast(types[b.dataset.type].label + ' is coming in a later update.'); return; }
        st.type = b.dataset.type; st.features = types[st.type].features.slice(); render();
      });
      if (key === 'features') A.$$('[data-feat]').forEach(c => c.onchange = () => {
        const f = c.dataset.feat; st.features = st.features.filter(x => x !== f); if (c.checked) st.features.push(f);
      });
      if (key === 'owner') {
        A.$('[data-addbr]').onclick = () => { save(key); st.branches.push(''); render(); };
        A.$$('[data-rmbr]').forEach(b => b.onclick = () => { save(key); st.branches.splice(+b.dataset.rmbr, 1); render(); });
        A.$('[data-create]').onclick = create;
      }
      if (key === 'printer') {
        A.$$('[data-seg] button').forEach(b => b.onclick = () => { st.width = +b.dataset.v; render(); });
        if (window.adaptable) window.adaptable.printers().then(list => {
          const sel = A.$('#pr'); if (!sel) return;
          list.forEach(p => { const o = document.createElement('option'); o.value = p.name; o.textContent = p.name + (p.isDefault ? ' (default)' : ''); if (p.name === st.printer) o.selected = true; sel.appendChild(o); });
        });
        A.$('#pr').onchange = e => { st.printer = e.target.value; };
        A.$('[data-test]').onclick = async () => {
          await A.try('updateSettings', { receipt: { width: st.width, printer: st.printer } });
          const s = await A.call('publicSettings');
          const sale = { number: 'TEST-000000', at: new Date().toISOString(), branch: st.branches[0], cashier: st.owner.name, payment: 'cash', status: 'complete',
            lines: [{ name: 'Test item', qty: 1, price_cents: 10000, discount_cents: 0, vat_rate: s.tax.vatRegistered ? 16 : 0, vat_cents: s.tax.vatRegistered ? 1379 : 0, total_cents: 10000 }],
            subtotal_cents: 10000, discount_cents: 0, vat_cents: s.tax.vatRegistered ? 1379 : 0, total_cents: 10000, tendered_cents: 10000, change_cents: 0 };
          A.printReceipt(sale, s);
        };
        A.$('[data-next]:last-child').addEventListener('click', () => A.try('updateSettings', { receipt: { width: st.width, printer: st.printer } }), { capture: true });
      }
      if (key === 'products') {
        A.$$('[data-imp]').forEach(b => b.onclick = () => A.importFlow(b.dataset.imp, res => {
          A.$('#impres').innerHTML = '<div class="card pop"><b class="good">' + A.icon('check') + ' Done.</b> ' + res.added + ' products added, ' + res.updated + ' updated' + (res.stockLines ? ', stock brought in for ' + res.stockLines + ' product lines' : '') + '.</div>';
        }));
        A.$('[data-finish]').onclick = () => { celebrate(); setTimeout(onDone, 500); };
      }
    }

    async function create() {
      if (!save('owner')) return;
      if (!st.owner.name) return A.toast('Please type your name.', 'err');
      if (!/^\d{4,8}$/.test(st.owner.pin)) return A.toast('The PIN must be 4 to 8 digits.', 'err');
      if (st.owner.pin !== st.owner.pin2) return A.toast('The two PINs are different.', 'err');
      const branches = st.branches.filter(Boolean);
      if (!branches.length) return A.toast('Please name at least one branch.', 'err');
      const res = await A.try('setup', {
        company: { name: st.name, tagline: st.tagline, logo: st.logo, logoInfo: st.logoInfo, kraPin: st.kraPin, email: st.owner.email },
        // Light or dark picked here also dresses the chosen look (each look keeps its own theme, ui/logo.js).
        look: st.look.mode === 'liquid' ? st.look : Object.assign({}, st.look, { looks: { [st.look.mode]: { own: true, theme: st.look.theme === 'light' && A.NATIVE_SHADE[st.look.mode] === 'dark' ? 'dark' : st.look.theme } } }), businessType: st.type, features: st.features,
        owner: { name: st.owner.name, pin: st.owner.pin, email: st.owner.email }, branches, tax: { vatRegistered: st.vat }
      });
      if (!res) return;
      st.created = true; st.owner.pin = st.owner.pin2 = '';
      localStorage.setItem('adaptable.branch', (await A.call('listBranches'))[0].id);
      A.toast('Your business is ready.', 'ok');
      st.step++; render();
    }

    /* Done: the droplet lands in the box once. Calm, no confetti. */
    function celebrate() { if (A.motion) A.motion.success(); }

    render();
  };
})();
