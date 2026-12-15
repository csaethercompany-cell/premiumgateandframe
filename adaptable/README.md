# Adaptable

Point of sale and stock for Kenyan businesses, by Csaether Vision. Logo: Liquid. First customer: Premium Gate & Frame.

This is Phase 1: the installable Windows app for one shop computer. Cloud sync between branches,
approval by email, M-Pesa prompts and KRA eTIMS come in later phases (see the plan doc).

## Run it

```
cd adaptable
npm install
npm start          # the desktop app (Electron)
npm test           # business-rule tests
npm run dev        # same screens in a browser at http://127.0.0.1:5177 (development only)
```

Windows installer: run the "Adaptable Windows installer" workflow in GitHub Actions, or on a Windows
computer run `npx electron-builder --win nsis`.

Several branches and the cloud on one computer (for testing):

```
node cloud/server.js --port 8787 --data ./cloud-data   # Adaptable Cloud; seller page at /operator
npm start -- --profile=Kariobangi                      # a second shop computer with its own data
npm start -- --cloud                                   # or run the cloud inside the desktop app
```

The Windows zip has three launchers for this: `1 Start Adaptable Cloud (test).cmd`,
`2 Kamakis computer.cmd` and `3 Kariobangi computer.cmd`.

## How branches work together (Phase 2)

- Each branch has its own computer, linked to the cloud. The first computer links with a company key
  from the seller; others join with a one-time code (Settings, Cloud, or the owner website).
- Every change is recorded by database triggers and sent up; each computer reads the cloud's list of
  changes from where it stopped. Versions come from a Lamport clock, so the copies always agree.
- Only a branch's own computer moves that branch's stock. Approvals can come from any computer, the
  owner website or an email link; the branch computer carries them out when it next syncs. If it no
  longer can (the stock was sold meanwhile), the request is rejected with the reason.
- Computers keep working offline and catch up later. Sign-in lockouts stay on each computer.
- Email sending is not switched on yet: approval emails wait on the seller page (`/operator`).

## How it keeps stock correct

- Data lives in one SQLite file on the shop computer (`%APPDATA%\Adaptable\data\adaptable.sqlite`).
  Each save is written to a temporary file, flushed and then moved into place, and the previous copy
  is kept as `.prev`. A copy is also kept every day for 30 days in `%APPDATA%\Adaptable\backups`.
- Stock is never typed in as a number. It is the sum of movements (deliveries, sales, voids, counts,
  transfers), and every movement belongs to a batch.
- A batch is one delivery of one product to one branch at one buying price and date. Sales take the
  oldest batch first, so the cost of every sale is the real buying price. Only an owner or admin can
  sell from a different batch, and that is recorded.
- Stock counts, transfers and voids are requests. Nothing changes until an owner or admin approves.
  A count applies the difference found at the time of counting. Transfers leave the sending branch
  on approval, show as on the way, and arrive only when the receiving branch confirms its count.
- Money is held in whole cents. VAT (16% by default, inside the price) applies only when the
  business is registered, per product (standard, zero-rated, exempt).
- Every change is in the activity log with who did it and when.

## Catalogue and website (Phase 3)

Products, Export catalogue makes a zip (catalogue.json, products.csv, README). Import it on another
shop or branch, or in the first-run wizard. Settings, Cloud, Your website switches on a product feed at
`<cloud>/feed/<id>.json` (prices and in-stock only).

## M-Pesa (Phase 4)

Settings, Payments takes the Daraja keys for this computer. On the till, choose M-Pesa, type the
customer's number and send the prompt; the app asks Safaricom every 3 seconds and completes the sale
when paid. A paid prompt can complete one sale, for exactly its amount. Totals with cents cannot be
sent to M-Pesa. Co-op Bank has no customer payment prompt API, so it stays a typed reference.

## Phase 5: pharmacy pack and licences

- Expiry dates per delivery (feature "Expiry dates", on for the Pharmacy type): the batch expiring
  first sells first, expired batches are never sold or sent, a stock count removes expired stock
  first, transfers keep the date, Reports, Expiring lists the next 90 days.
- Licences (`core/license.js`): the seller signs a licence (Ed25519) on the cloud's seller page with
  the seller key (kept only in the cloud data folder); every app checks it offline with the public
  key. 30-day trial from setup. Reminders only: selling is never blocked. The licence sets the
  branch limit.

## Built-in guide (0.5)

- **Hover tips**: rest the pointer on any button, tab, payment type or menu item for a plain-language explanation (`ui/guide.js`, `tipFor`).
- **Pause help**: if someone stops part-way (a sale in progress, a window left open, a screen with nothing done), a card suggests the next step and can point at the right button. An empty till between customers never nudges.
- **Guide panel**: the Guide button or F1 opens what the screen is for, step by step, and good-to-know notes, plus "Show me around".
- **Controls**: in the Guide panel, per computer: hover tips on/off and speed, pause help after 15 s / 30 s / 1 min / off, pause help on the till on/off.

## Liquid look (0.6)

The product is now shown as **Liquid** (data still lives in the `Adaptable` folder, so upgrades keep everything).

- Three modes on one codebase: `data-mode` = professional | normal | liquid, `data-motion` = on | off on `<html>` (`ui/logo.js`, `ui/style.css`).
- Owners/admins pick the company mode in Settings, Look (and can lock it); each person can override it and switch animations off from their name (top right). Saved per user (`users.ui_prefs`, schema v5), so it follows them to every computer.
- The living logo (`ui/logo.js`): spring simulation (lean, slosh, splash, droplet lag), only runs after an event and stops completely when still. Professional mode never animates. Logo files: `ui/brand/`, inlined by `tools/make-logo-data.py` into `ui/logo-data.js`.
- Ctrl+K searches products, screens and actions from anywhere.
- Staff can ask for their own account at the sign-in screen; owners/admins approve it and pick the role (Approvals).

## Code map

| Path | What it is |
| --- | --- |
| `core/schema.js` | Database tables |
| `core/service.js` | All business rules |
| `core/api.js` | The only door from the screens to the rules; keeps who is signed in |
| `core/importer.js` | Product spreadsheet (CSV) and old POS backup import |
| `core/sync.js` | Change recording, applying changes from elsewhere, the shop computer's sync client |
| `core/zip.js` | Catalogue zip files (write and read) |
| `core/mpesa.js` | M-Pesa payment prompts (Daraja STK push and query); keys stay on each computer |
| `core/license.js` | Licence codes: signing (seller) and offline checking (every app) |
| `cloud/server.js` | Adaptable Cloud: sync API, owner website, email approval links, seller page |
| `main.js`, `preload.js` | Desktop app: window, printing, backups, file picking |
| `ui/` | Screens: setup wizard, sign-in, sell, stock, deliveries, transfers, approvals, reports, settings |
| `ui/report.js`, `ui/xlsx.js` | Printed reports: one description becomes the A4 paper (print or PDF) and the Excel workbook; totals checked to the cent |
| `ui/report-list.js`, `ui/views-print.js` | Every printable report (what it reads and shows), and the Print / PDF / Excel buttons and preview |
| `test/` | Tests (`npm test`) |

## Standard till functions (0.7)

- **Customers** (new screen): name, phone, retail or wholesale prices, credit limit (admin only), statement with running balance, receive payment, print statement.
- **Wholesale prices**: each product can have a wholesale price; wholesale customers get it automatically at the till.
- **Split payments**: the Split button divides one sale across cash, M-Pesa, card, bank and credit; the parts must equal the total exactly.
- **Credit needs a saved customer**, and a sale that would pass the credit limit is stopped.
- **Hold and pick up** a sale (kept on this computer).
- **Returns and refunds** from Recent sales: choose quantities, refund method and reason. An admin approves (at once if an admin does it, or with an admin PIN at the till). Stock goes back into the batches it came from; profit and the Z report subtract the refund.
- **Shifts and Z report**: open a shift with the cash float, close it with the counted cash. The Z report shows sales by payment, refunds, credit collected, voids, expected cash and the difference. Old Z reports are under Reports, Shifts.

## Shifts per person and staff view (0.7.1)

- Settings, Staff, **"Each person starts their own shift before selling"**: when on, a sale is only allowed under the seller's own open shift. After signing in, Liquid asks to start a shift (or to take over the one that is open).
- **Take over**: the next person presses the open shift, both count the drawer, the old shift closes with a Z report on that count ("Handed over to ..."), and the new shift starts with that cash as its float. Admins can also just end someone's shift.
- Z reports list **Sold by** (each person's sales in the shift).
- Settings, Staff shows every user with role, sales this month, shifts, last sign-in and status, plus a table of **what each role can do**.

## Design 0.8

- New design system in `ui/style.css`, built to the standard of the PGF website: the company's main colour is finished like brushed metal for buttons, the selected item and badges; hairline cards with 22px corners; brushed dark plates for the company name, the Liquid mark and the sign-in screen; a glass top bar; light sweeps and sheens; Outfit and Manrope fonts bundled in `ui/fonts` (SIL Open Font Licence, works offline).
- One sliding highlight (in `ui/lib.js`) moves between choices in the sidebar, tabs, segments and categories.
- Animated tick boxes and switches.
- The logo's water is simulated (`ui/logo.js`): a row of springs forms the surface, so taps ripple, page changes slosh, signing in pours the box full, and a paid sale drops the droplet in with a splash. The loop stops when the water is still. The in-app Animations switch is the only thing that turns motion off (the Windows "animation effects" setting no longer does).
- Light on the logo follows the company colours by default (`look.glow = match`); "Liquid pink and blue" and a custom pair remain.
- **Design** is in the sidebar for everyone: your own look and animations, and for owners and admins the company colours (with ready pairs such as Ink and silver), logo, light or dark, the look for everyone and the light on the logo.

## Receipt designer 0.9

Settings > Receipt is now a full designer with a live preview that shows exactly what prints:
- Layout: move every part of the receipt up or down and switch parts off. The sale itself (number, items, total) always prints.
- Logo: on or off, three sizes, sharp black and white or shades of grey, and an optional separate logo just for receipts.
- Business lines: choose tagline, address, phone, email and KRA PIN.
- Social media: up to 8 handles, each with its own printable icon, under a heading you choose.
- QR codes: up to 4, any link or text. `{receipt}`, `{total}` and `{date}` are filled in from each sale.
- ETR and tax details: KRA PIN, CU serial number and a note. Liquid is not connected to KRA eTIMS yet, so no KRA invoice number or KRA check QR prints.

QR codes use qrcode-generator by Kazuhiko Arase (MIT), in ui/vendor/qrcode.js.

## Liquid takes on the company logo 0.10

- Logo standard (ui/brandfit.js, checked again in core/service.js): a real PNG with a see-through background, at least 500 pixels on its longest side once empty edges are cut off, no wider than 5:1 or taller than 1:3, crisp edges (no soft shadow or glow), and enough solid logo to see. A refused logo gets plain reasons and what to ask the designer for. Painted-on checkerboards and JPGs renamed to .png are caught.
- An accepted logo is trimmed and saved at up to 1024 pixels with what Liquid learned (light/dark, colours). Its colours become the company colours (still editable).
- The company mark: the logo inside the Liquid glass box, dipped into living water of the company colour. The water level adapts to each logo's shape. Used in the sidebar, sign-in screen, Design preview and setup.
- Logos added before 0.10 keep working as plain pictures until uploaded again.

## Speed and full looks 0.11

- Speed: the logo water now stops as soon as it looks calm (it used to keep redrawing for ever), draws at most 30 times a second, and only stirs on everyday presses in Liquid mode. Endless light sweeps and floating loops are gone (each plays once), no live blur is used, and screens and product tiles appear in 0.24 s. Measured on a 6x slowed CPU: idle work went from about 70% to about 1%.
- Professional, Normal and Liquid now each restyle the whole app (type, corners, buttons, sidebar, tables, tabs, cards). Liquid no longer forces dark: it works in light, dark and adaptable.
- Themes: Light (default), Dark, and Adaptable, which tints every surface from the company colour (ui/logo.js adaptable()).
- Reports: money-taken-each-day chart; A.reveal() makes rows slide in, totals count up and bars grow on every data screen.

## Packs and quotations 0.12

- Packs (schema v7, table product_packs): a product can also be sold or bought as a box, roll or bundle that holds a set number of its own unit. Stock, batches, costs and returns always stay in the product's own unit. A pack has its own price, or when that is empty its units at the normal (or wholesale) price. A pack's own barcode adds the pack at the till. Only an admin changes packs, because they carry prices.
- Buying in packs: orders and direct deliveries take a "Counted in" choice; 3 boxes of 100 at KSh 300 a box become 300 pieces at KSh 3 each.
- Selling in packs: sale_lines keep the stock quantity in qty plus pack_name and pack_qty; the receipt prints "2 Box of 100 x 450.00".
- Quotations (tables quotes, quote_lines): made from the till with Quote, printed on the receipt printer, listed under Quotations. No stock moves. Sell this fills the till; while the quotation is valid its prices are kept even if prices rose, after that it sells at today's prices. A quotation is sold once; one the customer turned down is cancelled.

## Exact numbers 0.13

- Audit fix: a sale that had items returned could still be voided, which put that stock (and money) back twice. Now refused, both when asking and when the void is carried out, and a return cannot be asked while a void waits.
- Second wall in addMovement: a stock record must name the same product and branch as its delivery batch, may not take a batch below zero, and must be a real non-zero number.
- Database guards (schema v8 triggers): stock records and sold lines can never be edited or deleted; batches keep product, branch and cost. Writing identical values (the cloud copy) still works.
- test/numbers.test.js: 2,500 seeded random actions (sales in units and packs, oversells, returns, voids, counts, transfers with shortfalls, deliveries, quotations) checked against a separate model; every product at every branch is compared after every action. Then the number check must be clean.
- Number check (Reports > Number check, checkNumbers()): compares every count with its records, sale totals with lines and payments, returns and transfers with the stock they moved.
- Product history (Stock > product > See the full history, productHistory()): every event with who, when, branch, change, before and after, shift, record number and details, plus product changes (price, name, packs) before and after; download for Excel. Buying prices hidden from cashiers.
- Report motion per look (html data-fx): Professional = quick precise rows, a scan line under each total, crisp bars; Liquid = rows float up, a band of light over each total, bars fill like liquid; Normal = gentle; Adaptable lets the company pick Still, Normal or Liquid (look.adaptMotion). Daily chart now stops at today and has a 7-day average line. All one-shot, transform/opacity/clip only.

## Security 0.14

- Data at rest: the data file and the daily copies are AES-256-GCM encrypted (core/db.js seal/unseal, header "LQENC1"). The 32-byte key is random per computer and stored wrapped by Windows for the signed-in account (Electron safeStorage = DPAPI) in data/data.key. A changed byte makes the file refuse to open. Older plain files open and are encrypted on the first save. Where safeStorage is unavailable the file stays plain rather than unopenable. "Save a backup copy" stays a plain SQLite file on purpose, so it can be opened on a new computer.
- Schema v9: the activity record (audit) and returned lines can never be edited or deleted (v8 already covers stock records and sold lines).
- Sync: the cloud address must be https://, except localhost and private shop-network addresses (test mode).
- PIN lockout (since 0.2): five wrong PINs lock that person for five minutes, recorded in the activity record.
- 0.14.1: "Save a backup copy" is for a signed-in owner or admin only (it is a readable copy of the whole business). Owners can put a backup back (Settings > Backup): Liquid shows what is in the copy first, keeps today's data as backups/before-restore-<time>.sqlite, writes the backup in place (encrypted), notes it in the activity record and restarts. Refused on a computer linked to the cloud.

## What you owe suppliers 0.15

- Schema v10: receipts (deliveries) keep their total, an on-credit flag and an optional pay-by date; new `supplier_payments` table (cash, M-Pesa, bank, cheque), which can never be edited or deleted. Synced like everything else.
- Receiving a delivery (direct or against an order) asks "Paid now" or "On credit (pay later)". On credit needs a supplier.
- Deliveries > Owed to suppliers: total owed, suppliers owed, overdue count; per supplier the oldest unpaid delivery (payments settle the oldest first), its pay-by date, last payment, a statement and Pay. A payment can never be more than what is owed. Owners, admins and accountants only. Nothing here changes stock or profit.

## Numbers checked three times 0.15.1

- Check 1 (code read): returns now take off cost of goods the value of the exact batches the stock goes back into, per sale line (it used an average of the line, so stock value and cost of goods could drift apart, and a sale with the same product on two lines could put stock back into the other line's batch). Money rounding is done after cleaning floating point dust (1.005 is 101 cents). Pack buying prices keep fractions of a cent per unit, so a delivery's total is exactly what the supplier charged. FIFO ties are broken by the order batches were written, so it is repeatable. A sale in a closed shift cannot be voided (its Z report is final); use Return.
- Profit now includes stock lost or found at counts and goods written off on the way (stockLostCents, stockFoundCents).
- Reports > Sales > Download CSV is now the full sales book: every sale and return, VAT, before VAT, discount, each payment type, cost; no row limit; a totals row equal to the figures on the page.
- Check 2 and 3: test/ledger.test.js runs seeded months of trading against a separate model with its own batches, and compares counts, batches, profit, VAT, cost of goods, stock value, Z reports, customer and supplier balances, the sales book and the stock reconciliation. LEDGER_SEEDS and LEDGER_STEPS make it bigger (250 x 800 was run). test/sync.test.js has a two-computer trading simulation.

## Liquid on a phone 0.16

- Phone layout (max-width 760px): bottom bar with Sell, Stock, Reports, Approvals and More (all screens, branch, search, guide, sign out); the sale is a sheet above the bar; forms in one column; tables scroll sideways; dialogs open from the bottom; 16px boxes so iOS does not zoom; no keyboard pop-up when a dialog opens.
- Phone access (core/phone.js, Settings > Phone, owner or admin; off at every start): an http server on port 8790 for the shop network only (private addresses). Turning it on makes a new secret link /p/<32 hex>/ shown as a QR code; everything (screens and api/) lives under that link, so an iPhone Home Screen icon keeps working. Each phone gets its own session cookie (api.phoneSession) and signs in with a PIN; the computer's own sign-in is untouched. Cloud linking, M-Pesa keys and imports are refused from a phone. Turning it off ends every phone session. Sign-ins from phones are in the activity record (phone.signin).
- Windows asks once to allow Liquid on the network: choose Private networks.

## Expenses and the day sheet 0.17

- Expenses has its own screen (Settings > Expenses switches it off for businesses that keep expenses elsewhere, and holds the category list).
- Anyone can **Ask to pay** (lunch, bus fare, transport for goods). A manager presses **Pay**, chooses how it was paid (M-Pesa, bank, cash from the drawer, other cash, cheque) and types the code. Only paid expenses count in profit.
- A paid expense is never edited or deleted (database triggers refuse it). An owner or admin cancels a wrong one with a reason; it stays in the list, crossed out. The same M-Pesa or bank code cannot be recorded twice.
- Cash from the drawer is taken now, at the branch whose drawer it came from, and comes off that shift's expected cash in the Z report. It cannot be cancelled once that shift is closed.
- Each expense can carry a branch (or All branches for a shared cost), who was paid, and a site or job (for example Mwihoko). Month totals by category, branch, payment method and site; a CSV for the accountant with a total line.
- Reports > Day sheet: each branch's day the way the accountant reports it (sales by payment method, unpaid customers, debts paid back, refunds, expenses, shift counts, cash to take to the bank, "No sales"), with Copy for WhatsApp.
- Deliveries keep the supplier's invoice number; when the invoice total is typed, the lines must add up to it to the cent.

## Looks, search and help 0.18

- App icon is the original Liquid render (ui/brand/liquid-app-icon.png), not a redrawn copy.
- Sign-in PIN is a normal password box with Enter to sign in; the on-screen keypad shows on touch screens or when asked for.
- Dropdowns open a Liquid list (keyboard arrows, Enter, Esc, type to jump) instead of the Windows one.
- Design: 12 themes that change the whole POS (side menu, page, buttons), a side menu choice (classic, light, dark, company colour), and two new looks: Executive (boardroom calm) and Functional (large clear text, nothing moving). Both are still looks, like Professional.
- A company without a logo gets its initials set inside the Liquid glass box, with water in its own colour.
- Search (Ctrl+K) finds anything, even misspelt ("hinj" finds hinges); when nothing matches exactly it shows the closest matches. If someone seems lost or idle, Liquid offers "Need any help?", which opens search.
- Get help (Guide panel or search): support contacts and a problem report sent by email or WhatsApp from the person's own app; nothing is sent automatically.
- Printing: a missing printer says "Printer not found" and offers Try again or Choose another printer; a printer that refuses the receipt page size is tried again on its own paper size.

## A year of trading 0.19

- `node test/year-run.js [days] [seed]` plays a full year at two shops (about 21,000 sales, shifts, deliveries, returns, counts, transfers, expenses) and times every action as the data grows. It checks the Number check, the sales book against the profit and loss, no negative stock, and that the day sheets add up to the year.
- What it found: after a year the data file is about 45 MB, and saving it on the till's own thread after every sale took longer each month. The file is now written by a worker thread (core/saver.js) a moment after each change, with the same safe .tmp/.prev steps; Liquid waits for it before closing, restoring a backup or quitting. After a sale only the sold products are read again.
- Day sheet: each branch's takings split into money for the goods sold (their buying price, to restock), VAT, and profit before expenses; also in the WhatsApp text.
- New product: Liquid points out look-alike names already in the list ("Gate hing 4in" finds "Gate hinge 4 inch"), so one item's stock is not split under two names.

## Jobs 0.20

- Work the business does itself (a gate fitted at a site, a production run, an event). Jobs screen (owner, admin, accountant): New job, Send stock (oldest deliveries first), Bring back leftovers (into the very deliveries the job took them from, newest first), Add a cost, Close.
- Job cost = materials sent less brought back, at buying price, plus paid expenses that name the job (Add a cost, or type an open job's exact name as the site of an expense).
- Profit and loss: `jobMaterialsCents` is taken off net profit. Number check: job lines equal the stock moved, never more back than sent, job costs equal batch values.
- Schema v12: jobs, job_moves, job_lines (never edited or deleted), expenses.job_id, movement kinds job_out and job_back. Synced to the cloud like other records.
- The three-times check (test/ledger.test.js) now opens, sends, brings back and closes jobs in its model; 120 runs x 800 actions passed. test/year-run.js runs a job each month.

## Phone layout fix 0.20.1

- On a phone the page now uses the whole width. A laptop-size rule was putting it in a 220px column.
- The top bar no longer lets the page show through in Liquid mode. Titles show in full.
- Tables stay on one line per row and slide sideways inside their card.
- The month chart labels every fifth day.
- Sign-in on a phone: the logo sits small in the corner, long company names wrap under it, and the name cards fit two across.

## Liquid HQ 0.21

- **Settings, HQ** links a shop computer to Liquid HQ. The computer sends a locked update every minute while it is online, and carries out approvals made on the HQ phone app. See `../hq/README.md` for the relay and the setup steps.
- **Settings, Phone, from anywhere** is a second door that opens this computer's own Liquid through a Cloudflare Tunnel (off unless turned on). The Wi-Fi door refuses anything that came through a tunnel or proxy.
- `core/hq.js` builds and locks the update. `test/hq.test.js` checks that locking, phone approvals (carried out once), joining, and lost-phone links all work.

## What to order 0.22

- **Deliveries, What to order** lists, for one branch, what to buy. It is worked out from what the branch really used (sales less voided sales, plus materials sent to jobs) over the last 2 weeks, month or 3 months. It orders enough for 1 week, 2 weeks or a month, never goes below a product's reorder level, and counts what is on hand and what is already on order.
- Products are grouped by supplier (the product's supplier, or the newest delivery's). Each group becomes a purchase order in one tap, or a message copied for WhatsApp. It only reads: nothing changes until an order is made.
- Liquid HQ updates now keep running stock totals (movements are append-only) and are only rebuilt when something was recorded. On a year of data that is about 50 ms a minute while selling, and 3 ms when nothing changed.

## One brand 0.23

- **The level.** In Liquid, money and stock are a straight line of liquid. The company's mark shows it: water in the box lies flat and only moves when something happens (sign-in fills it, a sale lifts it, a tap ripples it), then settles still.
- The side menu carries one brand: the company at the top (its logo in the Liquid box, or with no logo its first word filled with liquid in the company colour, and the branch under it). At the bottom only Help and a small "runs on Liquid" line. The Guide button left the top bar on computers (it stays on phones).
- Adaptable uses one colour: main buttons are the company colour itself, not silver or a second colour. Liquid panes catch light on their top edge and the main colour is a glossy pill (painted, never blurred). Big figures shrink to fit their card instead of breaking onto two lines.

## Depth 0.25

- **The way in.** Liquid opens on a dark stage: a hairline level draws out, the company's Liquid box fills, the company name rises letter by letter out of the level, then the stage lifts away to the sign-in. About two seconds, once per start; any key or click skips it; never with animations off or in the still looks (ui/depth.js).
- **Sign-in stage.** Dark, large type, staff as a list where a level of light rises behind a name under the pointer, and three glass boxes floating at different depths that lean with the pointer (moved only while it moves).
- **Shell.** The menu and the page float as two panes; the company's Liquid box is back at the top with its full name (a long single word is set smaller, never broken). Each title shows its number and rises out of a level line that draws under the top bar on every screen change.
- **Product tiles** hold a level of liquid that is the stock at this branch (full at three times the reorder level, amber when at or under it).
- Speed: only transform and opacity animate, each once; after sign-in no animation is running and the water is idle.

## A4 papers and commission (0.26)

- Any sale (Recent sales) has A4 invoice and Delivery note; any quotation has A4. Print on an office printer
  (Settings, Invoices picks it) or Save as PDF to send by WhatsApp or email. "Tax invoice" when VAT is on.
  Payment details (paybill, bank), terms and a bottom line come from Settings, Invoices; the customer's
  KRA PIN and address from their customer card.
- Commission: on the till, Commission (under the customer) writes it down for an agent, fundi or staff member,
  typed or from the agent's rate (% of the sale before VAT). It is owed until a manager pays it on the
  Commission screen; paying records one expense (category Commission) with the M-Pesa code, so profit counts it
  once, when paid. Commission can never be more than the sale; voiding a sale cancels commission not yet paid;
  paid commission never changes, and cancelling its expense makes it owed again. Sales by staff shows each
  person's selling, less returns, with profit. The Number check covers commission too.

## Deposits and barcode labels (0.27)

- Deposits: on a customer's card, Take a deposit records money paid before buying (it may be more than they
  owe; the account then holds it). A later sale on Credit (on account) uses it first. Give deposit back
  (managers, with a reason) never gives back more than is held; cash given back leaves the shift's drawer.
  Customer payment rows can never be changed or deleted. The day sheet shows deposits and deposits given back
  on their own lines.
- Barcode labels: Products, Labels. Code 128 of the product's barcode (or its code), with name, price and
  business name, on A4 sheets (24 or 65 labels, skipping labels already used) or a 50x25 / 40x30 label roll.
  Scanning a label on the till adds the product. Settings, Invoices picks the label printer.

## Calm (0.28)

Built to pass a demanding buyer, in Nairobi or New York: nothing that reads as a toy.

- **Choose the look at the start.** First-run setup now asks "How should Liquid look?" right after the type of
  business: Liquid (balanced, the default), Executive (serious) or Aesthetic (refined), each with a small drawing
  of the till, plus Functional, Professional and Normal. The look suiting the business type is marked
  (hardware and pharmacy: Executive; bar and salon: Aesthetic). Changeable any time in Design.
- **Aesthetic** (new): ivory paper, Cormorant Garamond for names and figures (OFL, ui/fonts), hairlines instead of
  shadows, the company colour as one flat ink, square corners; figures fade in and are shown as they are.
- **Liquid, calmer.** The water moves only when something happens (signing in, a paid sale, an error, a small
  settle between screens, a hand on the logo itself). It no longer tilts with the mouse or stirs on every press.
  Tailored corners instead of pills, one solid main colour instead of a two-colour gloss, no sweeping sheens,
  report bars settle without bouncing. The entrance sets the name as one line (1.6 s). The sign-in has no
  floating boxes and no line through the page. Setup ends without confetti.
- **Product tiles** show no placeholder initials and no stock "liquid": name, price, code and stock with a small
  dot (green, amber at the reorder level, red when out). About twice as many products fit on the till.
- **Fixed:** with more products than fit on screen, tiles collapsed to thin lines (grid rows shrank to zero).
  Executive's sale panel no longer pushes "Recent sales" onto a second line. Screen hints wrap instead of being
  cut mid-sentence; the "01 / 14" screen counter is gone. Zero stock is a quiet red figure, not a red alarm.

## Every report on paper, PDF and Excel (0.29)

- **Any report, any time.** Reports has a new tab, All reports, listing 24 reports in four groups (Money, Stock,
  People, Checks), each with Print, PDF and Excel. Press a report's name to pick the period, branch and options and
  see the paper before printing. The same buttons sit on the screen each report belongs to: Stock (stock on hand,
  stock count sheet), Products (price list), Deliveries (orders, what to order, owed to suppliers, supplier
  statement), Transfers, Jobs, Customers (who owes, each customer's statement), Quotations, Commission, Expenses,
  the day sheet, shifts, the number check, a product's full history and Settings, Activity.
- **The papers.** A4, upright or across (wide reports such as the sales book). The company's logo, name, address,
  phone, email and KRA PIN on top, in the company colour when it is dark enough to read; the report's name, period
  and branch; who printed it and when; key figures in small boxes; tables whose headings repeat on every page, with
  a double-ruled total line. Each page is numbered ("Page 2 of 5") with the company and report at its foot. Every
  paper ends with the black and white Liquid logo and "Powered by Liquid, made by C'saether Vision".
- **Excel.** Real .xlsx workbooks: numbers stay numbers (money with two decimals, dates as real dates), the company
  name on top, bold coloured headings, frozen heading row and filters, totals as SUBTOTAL formulas (they follow
  Excel's filters), printing set to fit the page width with page numbers. On the computer the file opens in Excel
  as soon as it is saved. "Everything for the accountant" puts profit and loss, sales book, expenses, stock value,
  suppliers, customers, shifts, commission and sales by staff into one workbook, one sheet each.
- **Exact numbers.** A report is made only from the shop's own records, through the same calls the screens use.
  Before any paper or file is made, every total column is added up again from its lines and compared with the
  total the records give, every profit and loss line is checked to add up, and every statement's running balance
  must step line by line to the balance on record. If anything differs by one cent, the report is refused with the
  reason instead of being printed. Profit and buying prices follow the Show profit switch.
- New reports that were not on screen before: stock count sheet (with an optional blind count that hides what
  Liquid says, space to write the count, and signatures), price list, profit and loss by branch (with a line for
  money not tied to one branch so the totals equal the business), purchase orders, transfers, quotations, jobs,
  customers who owe, and the activity record for any period.
- `listShifts` takes a period and up to 2,000 shifts for printing (the screen still shows the newest 100).

