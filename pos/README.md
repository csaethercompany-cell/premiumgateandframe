# PGF POS (stage 1)

Open `pos/index.html` (or `/pos/` on the site). Tabs: Sell, Stock, Products, Purchases, Data.

- Products are seeded from the catalogue in `../index.html` (`catalogue.js` is generated from its `FAM` list). Codes are the catalogue codes.
- Purchase orders can be received in full or in parts; each delivery is a goods received note (GRN) that adds stock to the PO's branch and updates the product's weighted average cost.
- Sales reduce stock at the selected branch and record the average cost at the time of sale.
- Stock on hand is derived from opening stock + deliveries − sales + adjustments, per branch.
- Data lives in this browser's localStorage (`pgf-pos-v1`). Use Data → Download backup daily. The data shape is documented at the top of `store.js`.
