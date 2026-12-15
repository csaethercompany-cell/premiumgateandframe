# POS reports

Open `pos/reports.html`. It reads the POS data saved on the same device (`localStorage` key `pgf-pos-v1`, or `PGFStore.load()` when `store.js` is present). With no sales yet it offers made-up sample data, which is never saved.

| Tab | What it shows |
| --- | --- |
| Profit and loss | Net sales, cost of goods sold, gross profit, stock losses, expenses, net profit, takings by payment method |
| Stock value | Stock on hand at average cost and at selling price, by category and by product, as at the end date |
| Low stock and reorder | Out of stock, at or below reorder level, or under 7 days of sales left; grouped by shop and supplier, with a suggested order |
| Sales by product | Quantity, sales, cost, profit, margin and share for each product |
| Sales by period | By day, week or month |
| Expenses | Enter running costs (rent, wages, transport...). The till doesn't record these. |

**Export for accountant (Excel)** downloads one workbook: profit and loss, sales by product, sales by month, daily takings, sales journal (every sale line), stock valuation, purchases, expenses, stock adjustments, and a notes sheet saying how the figures are worked out. Every tab also has its own CSV download, and **Print or save PDF** prints the tab on screen.

## How figures are worked out

- **Cost of goods sold: weighted average cost.** Each delivery re-averages the cost of stock on hand. A sale uses the `cost` the till saved on the sale line; older lines without one use the average on that day.
- **Each shop has its own average cost** when one shop is chosen. Transfers between shops are stock adjustments.
- **VAT** is only taken out of sales when `settings.vatRegistered` is true (rate `settings.vatRate`, default 16%, prices VAT-inclusive by default).
- **Credit sales** count as sales on the day they're made.
- **Stock losses** are negative adjustments at average cost, shown below gross profit.
- **Expenses with no shop** are shared and appear only in the all-shops view.
- **Suggested order** is the larger of the product's `reorderQty` and enough for the reorder level plus 30 days of recent sales.

## Files

- `reports.js`: calculations only, no page code (also runs in Node)
- `xlsx.js`: small Excel writer, no libraries
- `sample-data.js`: demo data generator
- `reports.html`: the page
- `test/reports.test.js`: run `node --test pos/test/`
