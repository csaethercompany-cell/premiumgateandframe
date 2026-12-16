/* Liquid's built-in guide. Three parts, all plain language:
 *  1. Hover tips: rest the pointer on any button, tab or box and a short explanation appears.
 *  2. Nudges: if someone stops part-way through something, a friendly card suggests the next step.
 *  3. The Guide panel (Guide button or F1): what this screen is for, step by step, and good-to-know notes.
 * Everyone can adjust the guide from the panel. Choices are kept on this computer. */
(function () {
  const A = window.A;

  /* ---------- the person's choices ---------- */
  const KEY = 'adaptable.guide';
  const DEFAULTS = { tips: true, tipWait: 'normal', nudge: 30, nudgeOnSell: true };
  A.guidePrefs = function () {
    let p = {};
    try { p = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { p = {}; }
    return Object.assign({}, DEFAULTS, p);
  };
  A.setGuidePrefs = function (patch) {
    localStorage.setItem(KEY, JSON.stringify(Object.assign(A.guidePrefs(), patch)));
    resetIdle();
  };
  const TIP_WAIT = { quick: 150, normal: 450, slow: 900 };

  /* ---------- what each control does ---------- */
  const NAV_TIPS = {
    quotes: 'Quotations: prices you give a customer before they buy. Print them, then sell them at the till later.',
    sell: 'The till. Find products, build the sale, take payment and print the receipt.',
    customers: 'People and businesses who buy from you: who owes what on credit, wholesale prices and statements.',
    stock: 'How much of each product is at every branch. Count stock here if the shelf and the system disagree.',
    products: 'Your product list: names, codes, selling prices, categories and VAT. Add one or bring in a whole list.',
    purchases: 'Orders to suppliers and deliveries received. Each delivery is kept as its own batch with its own buying price.',
    transfers: 'Stock moving between your branches. The branch that receives it counts and confirms what arrived.',
    approvals: 'Stock changes waiting for an admin. Nothing changes until an admin approves.',
    expenses: 'Money the business pays out: rent, lunch, fuel, transport, commission. Staff ask, a manager pays and types the M-Pesa code.',
    commission: 'Commission for agents and fundis who bring customers: what each one is owed, paying them with the M-Pesa code, and each staff member\'s sales.',
    reports: 'Sales, profit, stock value, the day sheet for each branch, and stock that is on the road. Download any of it for your accountant.',
    settings: 'Your business details, colours, receipt, VAT, payments, staff, branches, cloud and backups.'
  };
  const PAY_TIPS = {
    cash: 'The customer pays with notes and coins. Type what they hand you and Liquid shows the change.',
    mpesa: 'The customer pays with M-Pesa. If M-Pesa prompts are set up, their phone gets a payment request.',
    card: 'The customer pays with a bank card on your card machine. You can type the machine’s reference.',
    bank: 'The customer paid straight into your bank account. Type the bank reference so it can be traced.',
    credit: 'The customer will pay later. Choose the customer first; the amount is added to what they owe.',
    split: 'The customer pays part one way and part another, for example some cash and the rest by M-Pesa.'
  };
  const SETTINGS_TIPS = {
    business: 'Business name, phone, address and KRA PIN. These print on receipts.',
    look: 'Logo, colours, the look for everyone (Professional, Normal or Liquid) and the edge light colours.',
    receipt: 'Design the receipt: paper width, top and bottom messages, printer, and a test print.',
    tax: 'Turn VAT on or off, and set the rate.',
    pay: 'Set up M-Pesa payment prompts with your Daraja keys. The keys stay on this computer.',
    users: 'Add staff, give each person a role (cashier, accountant, admin) and their own PIN.',
    branches: 'Your shops and stores. Add another branch here.',
    cloud: 'Link this computer to the Liquid cloud so branches share stock, sales and approvals.',
    backup: 'Save a full copy of everything to a file you can keep safe.',
    licence: 'See your plan and trial days, and enter a licence code.',
    log: 'Who did what, and when. Nothing here can be edited.'
  };
  const REPORT_TIPS = {
    sales: 'Every sale in the period, with totals.',
    stock: 'What your stock is worth at the price you bought it.',
    transit: 'Stock that has left one branch and not yet been confirmed by the other.',
    exp: 'Costs like rent and transport. They come off profit.',
    expiry: 'Stock that has expired or will expire soon, so you can sell it first or return it.',
    all: 'Every report in Liquid, ready to print on A4, save as a PDF or open in Excel, with your company name on it.'
  };
  const PERIOD_TIPS = { today: 'Only today.', week: 'Today and the 6 days before.', month: 'From the 1st of this month to today.', lastmonth: 'The whole of last month.', custom: 'Pick your own start and end dates.' };
  /* Matched on the start of a button's words, ignoring case. */
  const TEXT_TIPS = [
    ['cancel', 'Close this without saving anything.'],
    ['new here', 'New member of staff? Make your own account with your own PIN. An admin approves it before you can sign in.'],
    ['send to my admin', 'Sends your account request. You can sign in once an owner or admin approves it.'],
    ['approve account', 'Lets this person sign in with the role you chose.'],
    ['refuse', 'This person will not be able to sign in.'],
    ['save a backup', 'Saves a complete copy of your data to a file. Keep it on a flash disk or in your email.'],
    ['save', 'Keep these changes.'],
    ['reject', 'Say no. Nothing changes, and the person who asked can see why.'],
    ['approve', 'Say yes. The change happens now, or on the branch’s computer at its next sync.'],
    ['next', 'Go to the next step.'],
    ['back', 'Go back one step. Nothing you typed is lost.'],
    ['download csv', 'Saves this table as a file that opens in Excel or Google Sheets.'],
    ['add to stock', 'Puts these items into stock at this branch.'],
    ['write off as lost', 'Records the missing items as lost. They leave stock for good.'],
    ['withdraw', 'Take back your own request before an admin answers it.'],
    ['stop waiting', 'Stop checking for this payment. If the customer already paid, you can still use it later.'],
    ['start selling', 'Open the till and make your first sale.'],
    ['skip', 'Leave this for now. You can come back to it from Settings.'],
    ['remove logo', 'Take the logo off. Your business name is shown instead.'],
    ['remove', 'Take this out.'],
    ['recent sales', 'See today’s sales, reprint a receipt or ask to void a sale.'],
    ['receive a delivery', 'Record goods a supplier delivered. Each delivery keeps its own buying price.'],
    ['receive', 'Record what arrived.'],
    ['put back at', 'The missing items were never sent. They go back into stock at the sending branch.'],
    ['opening stock', 'Enter what you already have on the shelves before you start using Liquid.'],
    ['make join code', 'Makes a one-time code that links another branch’s computer to your business.'],
    ['link this computer', 'Connects this computer to your business in the cloud.'],
    ['join', 'Use a join code from the owner to link this computer to an existing business.'],
    ['already using adaptable', 'This business already exists at another branch. Join it with a code from the owner.'],
    ['import', 'Bring in products from a catalogue zip, a spreadsheet (CSV) or a backup file.'],
    ['export catalogue', 'Saves your products, prices and categories into one zip, ready for a new branch or a website.'],
    ['edit', 'Change the details.'],
    ['create my business', 'Finish setting up and save everything.'],
    ['confirm what arrived', 'Count what came and type the numbers. Any difference is flagged.'],
    ['confirm received', 'Saves what arrived and adds it to this branch’s stock.'],
    ['ask to void', 'Ask an admin to cancel this sale. Stock comes back only after approval.'],
    ['add licence', 'Paste the licence code you received.'],
    ['record an expense', 'Record money the business paid out, with how it was paid and the M-Pesa code.'],
    ['ask to pay', 'Ask a manager to pay something for the shop. Nothing counts until it is paid.'],
    ['copy for whatsapp', 'Copies the day sheet as text, ready to paste into WhatsApp.'],
    ['mark as paid', 'Saves that this was paid, how, and the code.'],
    ['add branch', 'Add another shop or store.'],
    ['add another branch', 'Add another shop or store.'],
    ['move stock between branches', 'Ask to send stock to another branch. An admin approves, then the other branch confirms.'],
    ['test print', 'Prints a sample receipt so you can check the printer and the layout.'],
    ['print a test receipt', 'Prints a sample receipt so you can check the printer and the layout.'],
    ['print', 'Print this.'],
    ['new product', 'Add one product with its code, price and category.'],
    ['new order', 'Make an order for a supplier. Stock changes only when the delivery is received.'],
    ['add staff', 'Add a cashier, accountant or admin with their own PIN.'],
    ['sync now', 'Send and fetch the latest changes from the cloud right now.'],
    ['count stock', 'Type what is really on the shelf. Differences go to an admin to approve.'],
    ['send for approval', 'Sends this to an admin. Nothing changes until they approve.'],
    ['send now', 'As an admin this happens straight away and is written in the activity log.'],
    ['apply count', 'As an admin the count is applied now and written in the activity log.'],
    ['new sale', 'Clear the screen and start the next customer.'],
    ['close', 'Close this window.'],
    ['done', 'Finish.'],
    ['let’s begin', 'Start setting up your business. It takes about two minutes.'],
    ['check payment', 'Ask M-Pesa again whether the customer has paid.'],
    ['complete sale', 'Finish the sale, take the stock off and open the receipt.']
  ];

  function tipFor(el) {
    if (el.dataset.tip) return el.dataset.tip;
    if (el.dataset.nav) return NAV_TIPS[el.dataset.nav];
    if (el.dataset.pay) return PAY_TIPS[el.dataset.pay];
    if (el.dataset.st) return SETTINGS_TIPS[el.dataset.st];
    if (el.dataset.t && el.closest('#rtabs')) return REPORT_TIPS[el.dataset.t];
    if (el.dataset.v && el.closest('#per')) return PERIOD_TIPS[el.dataset.v];
    if (el.dataset.cat !== undefined) return el.dataset.cat ? 'Show only ' + el.dataset.cat + '.' : 'Show every product.';
    if (el.id === 'cloudChip') return 'Cloud link. Green means connected. Click to sync now.';
    if (el.id === 'licChip') return 'Your plan. Click to see details or enter a licence code.';
    if (el.id === 'signout') return 'Sign out so the next person can sign in with their own PIN.';
    if (el.id === 'guideBtn') return 'Open the guide for this screen. You can also press F1.';
    if (el.closest('.tile')) return 'Click to add one to the sale. Click again to add more.';
    if (el.closest('.qty')) return el.tagName === 'INPUT' ? 'Type the exact quantity.' : 'Change the quantity by one.';
    const words = (el.textContent || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (!words) return '';
    const hit = TEXT_TIPS.find(t => words.indexOf(t[0]) === 0);
    return hit ? hit[1] : '';
  }

  /* ---------- 1. hover tips ---------- */
  let tipEl = null, tipTimer = null, tipFor_ = null;
  function hideTip() { clearTimeout(tipTimer); tipTimer = null; tipFor_ = null; if (tipEl) tipEl.classList.remove('show'); }
  function showTip(el, text) {
    if (!tipEl) { tipEl = document.createElement('div'); tipEl.className = 'gtip'; tipEl.setAttribute('role', 'tooltip'); document.body.appendChild(tipEl); }
    tipEl.textContent = text;
    tipEl.classList.add('show');
    const r = el.getBoundingClientRect(), t = tipEl.getBoundingClientRect();
    let top = r.bottom + 10, left = r.left + r.width / 2 - t.width / 2;
    if (top + t.height > window.innerHeight - 8) top = r.top - t.height - 10;
    left = Math.max(8, Math.min(left, window.innerWidth - t.width - 8));
    tipEl.style.top = Math.max(8, top) + 'px'; tipEl.style.left = left + 'px';
  }
  // On a phone or tablet a tap also sends a mouseover, which left a tip hanging after every press.
  // Tips are for a pointer that hovers; touch gets none.
  let lastTouch = 0;
  document.addEventListener('pointerdown', e => { if (e.pointerType === 'touch' || e.pointerType === 'pen') { lastTouch = Date.now(); hideTip(); } }, true);
  document.addEventListener('touchstart', () => { lastTouch = Date.now(); hideTip(); }, { capture: true, passive: true });
  document.addEventListener('mouseover', e => {
    if (Date.now() - lastTouch < 1500) return;
    const el = e.target.closest && e.target.closest('button, [data-tip], [title], .tile, label.switch, select');
    if (!el || el === tipFor_) return;
    // A native title would show a second, plain tooltip. Keep its words as our tip instead.
    if (el.hasAttribute('title')) { if (!el.dataset.tip) el.dataset.tip = el.getAttribute('title'); el.removeAttribute('title'); }
    hideTip();
    if (!A.guidePrefs().tips || document.querySelector('.tour-tip')) return;
    const text = tipFor(el);
    if (!text) return;
    tipFor_ = el;
    tipTimer = setTimeout(() => { if (tipFor_ === el && el.isConnected) showTip(el, text); }, TIP_WAIT[A.guidePrefs().tipWait] || 450);
  });
  document.addEventListener('mouseout', e => { if (tipFor_ && !tipFor_.contains(e.relatedTarget)) hideTip(); });
  ['mousedown', 'keydown', 'wheel'].forEach(ev => document.addEventListener(ev, hideTip, true));
  // Hide only when the thing under the pointer moves, not when some other list scrolls by itself.
  document.addEventListener('scroll', e => { const t = e.target; if (tipFor_ && (t === document || (t.contains && t.contains(tipFor_)))) hideTip(); }, true);

  /* ---------- 2. nudges when someone pauses part-way ---------- */
  let idleTimer = null, nudgeEl = null, dismissedOn = null;
  function context() {
    if (document.querySelector('.tour-tip')) return null;
    const modal = document.querySelector('#overlay .modal');
    if (modal) {
      const h = (modal.querySelector('h2') || {}).textContent || 'this window';
      if (modal.querySelector('.pin-form')) return { key: 'pin', text: 'Type your PIN and press Enter. Forgot it? An owner or admin can set a new one in Settings, Staff.' };
      if (modal.querySelector('.spinner')) return null; // waiting on M-Pesa; the window already explains itself
      return { key: 'modal:' + h, text: '“' + h + '” is open. Fill in the boxes, then press the main (coloured) button. Press Cancel or Esc to go back without saving.', target: modal.querySelector('.btn.primary') };
    }
    if (document.querySelector('#drawer')) return { key: 'drawer', text: 'This panel shows the details. Use its buttons to make changes, or click outside it to close it.' };
    if (document.querySelector('.wizard')) return { key: 'wizard', text: 'Answer this step, then press Next. You can change every answer later in Settings.', target: document.querySelector('.wizard .nav .btn.primary') };
    if (!A.state || !A.state.user || !document.querySelector('#view')) return null;
    const v = A.state.view;
    if (v === 'sell') {
      if (!A.guidePrefs().nudgeOnSell) return null;
      if (!document.querySelector('#lines .cline')) return null; // an empty till is normal between customers
      return { key: 'sell-cart', text: 'There is a sale in progress. Check the quantities, pick how the customer is paying, then press Complete sale.', target: document.querySelector('[data-tour=complete]') };
    }
    const g = GUIDE[v];
    return g ? { key: 'view:' + v, text: g.nudge, target: g.nudgeTarget && document.querySelector(g.nudgeTarget) } : null;
  }
  /* Someone left Liquid alone, or has been moving around without doing anything: offer help once. */
  function lostContext() {
    if (!A.state || !A.state.user || !document.querySelector('#view') || document.querySelector('#overlay, #drawer, #palette, .tour-tip')) return null;
    return { key: 'lost:' + A.state.view, text: 'Do you need any help? Search for anything: a product, a customer, or what you want to do.', search: true };
  }
  function hideNudge() { if (nudgeEl) { nudgeEl.remove(); nudgeEl = null; } A.$$('.g-pulse').forEach(x => x.classList.remove('g-pulse')); }
  function showNudge(lost) {
    const c = lost ? lostContext() : context();
    if (!c || c.key === dismissedOn || (nudgeEl && nudgeEl.dataset.key === c.key)) return;
    hideNudge();
    nudgeEl = document.createElement('div');
    nudgeEl.className = 'nudge'; nudgeEl.dataset.key = c.key;
    nudgeEl.innerHTML = '<div class="nudge-ic">' + A.icon('help', 22) + '</div><div class="grow"><b>' + (c.search ? 'Need any help?' : 'Need a hand?') + '</b><p>' + A.esc(c.text) + '</p>' +
      '<div class="row">' + (c.search ? '<button class="btn small primary" data-n="search">' + A.icon('search', 15) + ' Search</button>' : '') + (c.target ? '<button class="btn small primary" data-n="show">Show me</button>' : '') +
      (A.state && A.state.user ? '<button class="btn small" data-n="guide">Open the guide</button>' : '') +
      '<button class="btn small ghost" data-n="later">Not now</button></div></div>';
    document.body.appendChild(nudgeEl);
    nudgeEl.addEventListener('mousedown', e => e.stopPropagation());
    nudgeEl.querySelectorAll('[data-n]').forEach(b => b.onclick = () => {
      const n = b.dataset.n;
      if (n === 'show' && c.target && c.target.isConnected) { c.target.scrollIntoView({ block: 'center', behavior: 'smooth' }); c.target.classList.add('g-pulse'); setTimeout(() => c.target.classList.remove('g-pulse'), 4000); if (nudgeEl) nudgeEl.remove(); nudgeEl = null; return; }
      if (n === 'guide') A.openGuide();
      if (n === 'search') { dismissedOn = c.key; hideNudge(); A.openSearch(); return; }
      dismissedOn = c.key; hideNudge();
    });
  }
  // Moving the pointer is not doing something: a person who only wanders around is offered help too.
  let lostTimer = null;
  function resetIdle(e) {
    if (e && nudgeEl && nudgeEl.contains(e.target)) return;
    if (e && e.type === 'mousemove') { if (!idleTimer) armIdle(); return; }
    clearTimeout(idleTimer); idleTimer = null;
    clearTimeout(lostTimer); lostTimer = null;
    if (e && nudgeEl) hideNudge();
    armIdle();
  }
  function armIdle() {
    const s = A.guidePrefs().nudge;
    if (!(s > 0)) return;
    if (!idleTimer) idleTimer = setTimeout(() => { idleTimer = null; showNudge(false); }, s * 1000);
    // Twice as long with nothing done at all: offer search, whatever the screen.
    if (!lostTimer) lostTimer = setTimeout(() => { lostTimer = null; if (!nudgeEl) showNudge(true); }, s * 2000);
  }
  ['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart'].forEach(ev => document.addEventListener(ev, resetIdle, true));
  A.guideViewChanged = function () { dismissedOn = null; hideNudge(); resetIdle(); };

  /* ---------- 3. the Guide panel ---------- */
  const GUIDE = {
    quotes: {
      what: 'Quotations are prices written down for a customer before they buy. Nothing leaves the shelf until the quotation is sold at the till.',
      steps: ['On the till, add the products as for a sale, then press Quote.', 'Type who it is for and how many days the prices hold, then save. It opens ready to print.', 'When the customer comes back, open the quotation here and press Sell this. The till fills in with the same items and the quoted prices.', 'Change quantities if they want fewer or more, take payment and complete the sale as usual.'],
      good: ['While a quotation is valid, its prices are kept even if your prices go up.', 'After the date passes it shows as Expired and sells at today\'s prices.', 'A quotation can be sold only once. Cancel one the customer turned down.'],
      nudge: 'Click a quotation to print it or sell it.',
      nudgeTarget: '#qtab'
    },
    customers: {
      what: 'Your saved customers. A customer is needed to sell on credit, and wholesale customers automatically get wholesale prices at the till.',
      steps: ['Press New customer and type their name and phone. You can also add one from the till with Add customer.', 'Click a customer to see their statement: every credit sale, return and payment, with the running balance.', 'When they pay what they owe, open them and press Receive payment.'],
      good: ['Only an admin can give wholesale prices or set a credit limit.', 'A sale that would take a customer above their credit limit is stopped.', 'Payments received are counted in the shift, so the cash drawer still balances.'],
      nudge: 'Click a customer to see what they owe, or press New customer to add one.',
      nudgeTarget: '#cadd'
    },
    sell: {
      what: 'This is the till. Everything sold here takes stock off this branch straight away and shows in the reports.',
      steps: ['Find the product: type part of its name or code in the search box, scan its barcode, or click a category. From any screen, Ctrl+K searches everything.', 'Click a product to add one. Click again to add more, or type the quantity in the sale on the right.', 'Pick how the customer pays: Cash, M-Pesa, Card, Bank or Credit.', 'For cash, type what the customer gave you. The change is worked out for you.', 'Press Complete sale. The receipt opens, ready to print.'],
      good: ['Faded products have no stock at this branch.', 'Stock is sold oldest delivery first, so the profit uses the real buying price.', 'Made a mistake after finishing? Open Recent sales and ask to void it. An admin approves.', 'With M-Pesa prompts set up, the customer gets a request on their phone and Liquid shows you the moment they have paid.']
    },
    stock: {
      what: 'How much of every product is at each branch, worked out from every sale, delivery, transfer and approved count.',
      steps: ['Search for a product, or scroll the list.', 'Click a product to see its batches: when each delivery came, its buying price and what is left.', 'If the shelf and the screen disagree, press Count stock and type what you really have.'],
      good: ['A number with a green dot is in stock, a dark filled number is at or below the product\u2019s reorder level, and red means none left.', 'A count from staff goes to an admin first. Stock only changes when they approve.', '“2 prices” means the stock came in on deliveries with different buying prices.'],
      nudge: 'Looking for something? Search above, click a product to see its batches, or press Count stock if the shelf is different.',
      nudgeTarget: '#count'
    },
    products: {
      what: 'Your list of things you sell. Each product has a code, a name, a selling price, a category and a VAT setting.',
      steps: ['Press New product to add one, or Import to bring in a whole list at once.', 'Click any product to change its price or details.', 'Use Opening stock once, when you start, to enter what is already on your shelves.', 'Export catalogue makes a zip of all your products for a new branch or your website.'],
      good: ['Changing a selling price never changes past sales or receipts.', 'Buying prices come from deliveries, not from here.'],
      nudge: 'You can add a product with New product, click one to edit it, or bring in a whole list with Import.'
    },
    purchases: {
      what: 'Orders you send to suppliers and the deliveries you receive. Every delivery becomes its own batch with its own date and buying price.',
      steps: ['Press New order to list what you want from a supplier (optional).', 'When goods arrive, press Receive a delivery.', 'Pick the supplier, then type each product, how many came and what each one cost.', 'Save. The stock is added at once and the buying price is remembered for profit.'],
      good: ['An order alone does not change stock. Only a received delivery does.', 'If expiry dates are switched on, type the expiry date for each line.', 'If you will pay the supplier later, choose On credit. Owed to suppliers then shows what you owe, by when, and lets you record each payment.'],
      nudge: 'When goods arrive from a supplier, press Receive a delivery and type what came and what it cost.',
      nudgeTarget: '#direct'
    },
    transfers: {
      what: 'Stock moving between your branches. Nothing is lost on the way: the sending branch sends, and the receiving branch counts and confirms.',
      steps: ['Press Move stock between branches, pick where it goes, and add the products and quantities.', 'An admin approves. The stock leaves the sending branch and shows as on the way.', 'At the receiving branch, open the transfer, count what came, and press Confirm received.', 'If something is missing, an admin decides: write it off as lost, or put it back at the sending branch.'],
      good: ['A number on Transfers in the menu means stock is waiting for this branch to confirm.', 'Each branch only changes its own stock, so the numbers always add up.'],
      nudge: 'To send stock, press Move stock between branches. If stock has arrived here, open it and confirm what came.'
    },
    approvals: {
      what: 'Every stock change that is not a sale or a delivery waits here until an admin says yes or no: counts, transfers and voided sales.',
      steps: ['New staff accounts appear at the top: choose their role, then Approve account.', 'Read each request: what product, the number before and after, the reason, and who asked.', 'Press Approve to make the change, or Reject to refuse it.', 'Staff see their own requests here and can withdraw one before it is answered.'],
      good: ['Admins can also approve from the owner website or from the email link.', 'Approved changes from another branch are made by that branch’s computer at its next sync.'],
      nudge: 'Each card is one request. Press Approve to make the change, or Reject to refuse it.'
    },
    expenses: {
      what: 'Every payment the business makes that is not for stock: rent, salaries, lunch, fuel, transport, commission, materials for a job.',
      steps: ['Press Record an expense, choose the category, type the amount and how it was paid, and the M-Pesa or bank code.', 'Choose the branch it belongs to, or All branches for a shared cost like the owner\u2019s fuel. Add the site (for example Mwihoko) for job costs.', 'Staff who need money press Ask to pay. It waits under Waiting to be paid until a manager presses Pay.', 'Month totals shows the month by category, branch, payment method and site. Download it for the accountant.'],
      good: ['A paid expense is never edited or deleted. A wrong one is cancelled with a reason and stays in the list, crossed out.', 'The same M-Pesa code cannot be recorded twice.', 'Cash from the drawer comes off the open shift, so the Z report still balances.', 'Only paid expenses count in profit.'],
      nudge: 'Press Record an expense, or Ask to pay if you need a manager to pay something.'
    },
    jobs: {
      what: 'Work the business does itself, such as a gate fitted at a site, a production run or an event. Stock sent to the job is its materials cost; labour, food and transport paid for it are added.',
      steps: ['Press New job, name it (for example Mwihoko gate) and pick the branch the stock comes from.', 'Press Send stock and add the products that go to the site.', 'When the work is done, press Bring back leftovers and type what came back.', 'Press Add a cost for labour, food or fare, or type the job name as the site when recording an expense.', 'Close the job when it is finished. What is still at the job counts as used.'],
      good: ['Stock leaves oldest deliveries first and comes back into the same deliveries, so the job cost is exact.', 'Profit and loss shows job materials as their own line, taken off net profit.', 'Nothing sent or brought back can ever be changed or deleted.'],
      nudge: 'Press New job when work starts at a site, then Send stock.'
    },
    commission: {
      what: 'Commission for whoever brings a sale: a fundi who sends a customer, a sales agent, or one of your staff on a rate.',
      steps: ['On the till, press Commission under the customer, pick the agent (or type a new name and phone) and type the amount. An agent with a rate needs no amount.', 'For an earlier sale, open it from Recent sales and press Commission.', 'Here, under Owed, tick what you are paying and press Pay. Type the M-Pesa code.', 'Month shows each agent\u2019s earned, paid and owed, with a download for the accountant. Sales by staff shows each person\u2019s own selling.'],
      good: ['Paying records one expense under Commission, so profit counts it once, on the day it is paid.', 'Commission can never be more than the sale. Voiding a sale cancels commission not yet paid.', 'Paid commission is never changed. Cancelling the payment makes it owed again.'],
      nudge: 'Open Owed to see who is waiting to be paid, then tick and press Pay.'
    },
    reports: {
      what: 'How the business is doing: sales, profit from real buying prices, stock value, expenses, and stock on the road.',
      steps: ['Pick a period at the top: Today, Last 7 days, This month, Last month or your own dates.', 'Pick one branch or all branches.', 'Switch Show profit off to hide profit and buying prices, so you can share the screen or the file.', 'Use the tabs below for details, and Download CSV to open it in Excel.'],
      good: ['Net profit = sales before VAT − cost of goods sold − paid expenses − stock lost in counts + stock found − materials used on jobs.', 'Day sheet: each branch\u2019s day the way the accountant reports it, with a Copy for WhatsApp button.', 'Cost of goods uses the exact buying price of the delivery each item came from.'],
      nudge: 'Pick a period and branch at the top. Turn Show profit off before sharing the screen.'
    },
    settings: {
      what: 'Everything about your business: details, look, receipt, VAT, payments, staff, branches, cloud, backups and licence.',
      steps: ['Choose a tab along the top.', 'Change what you need, then press Save on that tab.'],
      good: ['Each person can pick their own look (Professional, Normal or Liquid) and switch animations off from their name at the top right, unless you lock one look for everyone in Settings, Look.', 'Only owners and admins can open Settings.', 'The Activity tab keeps a record of every important action and cannot be edited.', 'Make a backup now and then and keep it somewhere safe.'],
      nudge: 'Pick a tab at the top. Each tab has its own Save button.'
    }
  };

  A.openGuide = function () {
    hideNudge();
    const v = A.state && A.state.view, g = GUIDE[v] || GUIDE.sell;
    const title = (A.$('#title') || {}).textContent || 'Liquid';
    const p = A.guidePrefs();
    const seg = (k, opts, cur) => '<div class="seg" data-gk="' + k + '">' + opts.map(o => '<button data-v="' + o[0] + '" class="' + (String(cur) === String(o[0]) ? 'on' : '') + '">' + o[1] + '</button>').join('') + '</div>';
    const d = A.drawer('<div class="mh row"><h2 class="grow" style="margin:0">' + A.icon('help', 22) + ' Guide: ' + A.esc(title) + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<p class="g-what">' + A.esc(g.what) + '</p>' +
      '<h3>Step by step</h3><ol class="g-steps">' + g.steps.map(s => '<li>' + A.esc(s) + '</li>').join('') + '</ol>' +
      '<h3>Good to know</h3><ul class="g-good">' + g.good.map(s => '<li>' + A.esc(s) + '</li>').join('') + '</ul>' +
      '<div class="row" style="margin:18px 0 8px"><button class="btn primary" id="gTour">' + A.icon('sell', 18) + ' Show me around</button><button class="btn" id="gAbout">About Liquid</button><button class="btn" id="gHelp">' + A.icon('help', 18) + ' Get help or report a problem</button></div>' +
      '<div class="card g-prefs"><h3>Guide settings for this computer</h3>' +
      '<div class="g-pref"><div><b>Hover tips</b><div class="small muted">Short explanations when you rest the pointer on a button.</div></div>' + seg('tips', [[true, 'On'], [false, 'Off']], p.tips) + '</div>' +
      '<div class="g-pref"><div><b>How fast tips appear</b></div>' + seg('tipWait', [['quick', 'Quick'], ['normal', 'Normal'], ['slow', 'Slow']], p.tipWait) + '</div>' +
      '<div class="g-pref"><div><b>Help when I pause</b><div class="small muted">A friendly suggestion if nothing happens for a while part-way through something.</div></div>' + seg('nudge', [[15, '15 s'], [30, '30 s'], [60, '1 min'], [0, 'Off']], p.nudge) + '</div>' +
      '<div class="g-pref"><div><b>Pause help on the till</b><div class="small muted">Only while a sale is unfinished. Never between customers.</div></div>' + seg('nudgeOnSell', [[true, 'On'], [false, 'Off']], p.nudgeOnSell) + '</div>' +
      '<p class="small muted">Tip: press F1 on any screen to open this guide.</p></div>');
    d.querySelector('#gTour').onclick = () => { A.closeDrawer(); A.startTour(true); };
    d.querySelector('#gHelp').onclick = () => { A.closeDrawer(); A.openHelpDesk(); };
    d.querySelector('#gAbout').onclick = () => { A.closeDrawer(); A.go('about'); };
    d.querySelectorAll('.seg[data-gk] button').forEach(b => b.onclick = () => {
      const k = b.parentNode.dataset.gk, raw = b.dataset.v;
      const val = raw === 'true' ? true : raw === 'false' ? false : /^\d+$/.test(raw) ? +raw : raw;
      A.setGuidePrefs({ [k]: val });
      b.parentNode.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    });
  };
  document.addEventListener('keydown', e => { if (e.key === 'F1' && A.state && A.state.user && document.querySelector('#view')) { e.preventDefault(); A.openGuide(); } });

  /* ---------- 4. Get help: Liquid support contacts and reporting a problem ----------
   * The contacts are filled in by Csaether Vision. A blank one is simply not shown. */
  const SUPPORT = { name: 'Csaether Vision', email: '', phone: '', hours: '' };
  A.SUPPORT = SUPPORT;
  A.openHelpDesk = function (prefill) {
    hideNudge();
    const screen = (A.$('#title') || {}).textContent || '';
    const wa = SUPPORT.phone ? SUPPORT.phone.replace(/\D/g, '').replace(/^0/, '254') : '';
    const d = A.drawer('<div class="mh row"><h2 class="grow" style="margin:0">' + A.icon('help', 22) + ' Get help</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<p class="g-what">Stuck, or something is not working? Search first: it finds products, screens and how to do things. If that does not solve it, tell us here.</p>' +
      '<p><button class="btn primary" id="hdSearch">' + A.icon('search', 18) + ' Search for anything</button> <button class="btn" id="hdGuide">Guide for this screen</button></p>' +
      '<div class="card"><h3>Liquid support</h3><p class="small muted" style="margin-top:-6px">By ' + A.esc(SUPPORT.name) + (SUPPORT.hours ? ', ' + A.esc(SUPPORT.hours) : '') + '</p>' +
        (SUPPORT.email ? '<p class="hd-c">' + A.icon('quote', 16) + ' <b>' + A.esc(SUPPORT.email) + '</b></p>' : '') +
        (SUPPORT.phone ? '<p class="hd-c">' + A.icon('phone', 16) + ' <b>' + A.esc(SUPPORT.phone) + '</b> (call or WhatsApp)</p>' : '') +
        (!SUPPORT.email && !SUPPORT.phone ? '<p class="small muted">Support contacts will appear here.</p>' : '') + '</div>' +
      '<div class="card" style="margin-top:12px"><h3>Report a problem</h3>' +
        '<label class="field"><span>What went wrong?</span><textarea id="hdText" rows="5" style="width:100%" placeholder="For example: the receipt did not print after the sale">' + A.esc(prefill || '') + '</textarea></label>' +
        '<p class="small muted">Liquid adds the screen you were on (' + A.esc(screen) + '), your name, the branch and the Liquid version, so support can see what happened. No passwords or PINs are ever included.</p>' +
        '<div class="row">' + (SUPPORT.email ? '<button class="btn primary" data-hd="mail">Send by email</button>' : '') + (wa ? '<button class="btn primary" data-hd="wa">Send on WhatsApp</button>' : '') +
        '<button class="btn" data-hd="copy">Copy the message</button></div></div>');
    d.querySelector('#hdSearch').onclick = () => { A.closeDrawer(); A.openSearch(prefill); };
    d.querySelector('#hdGuide').onclick = () => { A.closeDrawer(); A.openGuide(); };
    d.querySelectorAll('[data-hd]').forEach(b => b.onclick = async () => {
      const text = d.querySelector('#hdText').value.trim();
      if (!text) { A.toast('Write what went wrong first.', 'err'); return; }
      const u = A.state.user || {}, co = (A.state.settings && A.state.settings.company.name) || '';
      const body = text + '\n\n---\nBusiness: ' + co + '\nPerson: ' + (u.name || '') + ' (' + (u.role || '') + ')\nBranch: ' + A.branchName() + '\nScreen: ' + screen + '\nLiquid ' + ((A.state.device && A.state.device.version) || '') + '\nTime: ' + new Date().toLocaleString('en-KE');
      await A.try('reportProblem', { text, screen });
      if (b.dataset.hd === 'mail') window.open('mailto:' + SUPPORT.email + '?subject=' + encodeURIComponent('Liquid problem: ' + co) + '&body=' + encodeURIComponent(body));
      else if (b.dataset.hd === 'wa') window.open('https://wa.me/' + wa + '?text=' + encodeURIComponent(body));
      else { try { await navigator.clipboard.writeText(body); } catch (e) { const t = document.createElement('textarea'); t.value = body; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); } A.toast('Copied. Paste it into an email or WhatsApp to support.', 'ok'); return; }
      A.toast('Your email or WhatsApp opens with the message ready. Press send there.', 'ok');
    });
  };

  /* Other words people use for each screen, so search finds it. */
  A.SEARCH_WORDS = {
    sell: 'till checkout cashier sale pos', quotes: 'quotation estimate proforma', customers: 'debtors credit owes client buyer deposit advance paid ahead lay-by layby',
    stock: 'inventory stock take count shelf quantity', products: 'items prices catalogue price list', purchases: 'supplier delivery grn order lpo goods',
    transfers: 'move send branch', approvals: 'requests approve pending', expenses: 'expense rent lunch fuel fare salary bills paid out petty cash', commission: 'commission agent fundi broker referral salesperson sales rep staff performance', jobs: 'job site project mwihoko installation fitting production run event materials labour',
    reports: 'report profit sales summary accountant excel csv day sheet', design: 'colour color theme logo look font dark light', settings: 'setup configure staff vat receipt printer backup'
  };

  /* One sentence under each screen's title. */
  A.SCREEN_HINTS = {
    quotes: 'Prices written down for customers. Sell one from here when they come back.',
    customers: 'Who owes you, who gets wholesale prices, and their statements.',
    sell: 'Find a product, add it to the sale, pick how the customer pays, then Complete sale.',
    stock: 'What you have at each branch. Click a product to see its deliveries.',
    products: 'What you sell and for how much.',
    purchases: 'Record what suppliers deliver. Each delivery keeps its own buying price.',
    transfers: 'Send stock to another branch, or confirm stock that arrived here.',
    approvals: 'Stock changes waiting for a yes or no from an admin.',
    expenses: 'Money paid out, with the M-Pesa code. Staff ask, managers pay.',
    jobs: 'Work you do yourselves: stock sent to a site, leftovers back, and what each job really cost.',
    commission: 'Who brought which sale, what each agent is owed, and paying it with the M-Pesa code.',
    reports: 'How the business is doing. Turn off profit to share safely.',
    settings: 'Your business, your look, your staff and your devices.'
  };
})();
