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

## Code map

| Path | What it is |
| --- | --- |
| `core/schema.js` | Database tables |
| `core/service.js` | All business rules |
| `core/api.js` | The only door from the screens to the rules; keeps who is signed in |
| `core/importer.js` | Product spreadsheet (CSV) and old POS backup import |
| `main.js`, `preload.js` | Desktop app: window, printing, backups, file picking |
| `ui/` | Screens: setup wizard, sign-in, sell, stock, deliveries, transfers, approvals, reports, settings |
| `test/` | Tests (`npm test`) |
