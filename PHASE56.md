# Phase 5.6 | Shopping, suppliers and receiving

## Independent review

Use development/pis-001-phase-5 in D:\Projects\smartstock. Keep PORT and MONGODB_URI unset. Use only a fresh disposable QA database, leaving previous test copies intact. Run `node --test server/shopping.test.js`, `npm test`, `npm run lint` and `npm run build`. Capture each run under a unique name outside Git.

1. Launch `npm run qa` with a unique synthetic manager password, then `npm run qa:ui` separately. Check the QA badge at http://127.0.0.1:5174 and compare the database at http://127.0.0.1:3001/api/health with the QA terminal. Stop both with Ctrl+C after review.
2. Use synthetic products with 10 units each. Link raw milk (ml), raw flour (kg) and cooked portions (each) in Recipe Management. From Shopping open Suppliers, add a fictitious supplier and reopen after saving. Edit the supplier and check inactive suppliers cannot be selected for new orders.
3. Under Orders create a shopping list for 1 L milk and 0.5 kg flour. Cooked portions must be absent. Edit the draft, mark ordered, reload and verify inventory is unchanged. All order actions are local. No supplier is contacted.
4. Under Receiving enter a unique reference and 250 ml milk plus 500 g flour. Verify stock becomes 260 mL and 510 g. Check the receipt, activity and movements. Try the same reference with different case and spacing on another order. Verify no stock changes. Reject excess quantities, incompatible units and fractions of a base unit. Receive the remaining 0.75 L with another reference or close the remainder on a separate partial order.
5. Race two windows on one order and race receiving with inventory adjustment. Only one competing write should apply. Check Retry save after a lost response. The focused suite simulates acknowledgement loss, independent writers and database restart.
6. Test staff with each permission separately, then no permissions. Verify attribution in My Activity and team audit. Check desktop and 360px navigation, scrolling, labels, keyboard dismissal, focus return and long names.

## Contract and limits

GET shopping returns current revisions. POST suppliers, orders, order-status and receipts require respectively suppliers, shop, shop and receive. Managers have all rights. GET receipts pages 20 records for shop, receive or audit. Supplier contacts require suppliers. Employee attribution is visible to the author and audit viewers.

Each journaled inventoryEvents append includes authenticated actor, time, request ID and revision. Supplier and non-receipt order revisions have empty stock effects. Receipt revisions also reserve the supplier's normalized delivery reference and every product/version in the same unique-index protected write. Exact retries by the original employee return the original result. Changed commands, stale state and competing claims conflict. Reopen and review after conflict. The browser retains unresolved commands locally per employee and verified database, including entered supplier details until resolved.

One supplier per order, up to 20 distinct stock products. Positive decimal strings with at most three places must convert exactly to safe whole g, mL or pieces. Leave undelivered lines blank. Supply one stable unique delivery reference per supplier and delivery, even across orders. Different references for the same physical delivery cannot be detected automatically. Deactivation blocks new orders but existing orders can be fulfilled. Changed raw links can require cancellation or closing the balance and reordering.

Use a single API process for planning and supplier coordination. Database uniqueness protects competing order and stock revisions across writers. Cross-process catalogue and supplier changes are outside the supported configuration. Current order and supplier lists are unpaged. No integrations, live ordering, payment or migration.
