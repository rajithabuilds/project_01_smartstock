# Phase 5.8 | Daily reconciliation and reports

## Independent review

Check development/pis-001-phase-5 in D:\Projects\smartstock. Use synthetic disposable data only. Leave PORT and MONGODB_URI unset. Check ports first and leave existing services untouched. Run `node --test server/reports.test.js`, `npm test`, `npm run lint` and `npm run build`. Capture each run in a unique log outside Git.

1. When ports 3001 and 5174 are free, launch a fresh `npm run qa` with a synthetic manager password and `npm run qa:ui` separately. Verify the QA badge and matching disposable database at http://127.0.0.1:3001/api/health before use. Stop only your own processes after review.
2. Use Reports & Analysis at desktop and 360px widths. Check date navigation, search, long product names, keyboard focus and dismissal. Check site-local today and a historical read-only day. Verify users with View daily reports cannot submit changes and users without either report permission cannot read. Reconcile stock and record waste permits both operations. Team attribution also requires audit access.
3. Start with 30 stock units. Record 3 wasted with a reason, then physically count 25. Confirm variance -2, waste -3 and remaining 25. Verify both movements, reasons and Activity. A matching count records zero variance. Reject negative counts, fractional base quantities, excessive waste and unexplained differences.
4. Use synthetic deliveries, preparation and sales from PHASE54–56. Verify each product separately. Opening plus signed deliveries, raw use, cooked output, sales consumption, waste, manual adjustments and count variance equals remaining. A product created that day contributes its initial balance to opening. Archived products appear through their archive day.
5. Race a count with another stock movement. Only one can claim the same version. Reopen and recount after conflicts. Retry the original command after an uncertain save. The isolated tests cover duplicate requests, lost responses, restart, precision and both Auckland daylight-saving transitions.

## Scope and limits

GET reports uses the current restaurant time zone (default Pacific/Auckland), including historical days. Changes to that setting regroup history. Report generation reads the full expanded stock history in product version order. This is intended for local volumes. Days are live views, without a locked close. Inventory movement reasons are never guessed to be wastage. Manual use and restock are other adjustments. Base units come from recorded effects or an unambiguous active ingredient link. Otherwise the label is stock units. Products and units are never summed together.

POST reconcile applies a current-day count or wastage for one product. The authenticated actor, reason, timestamp, delta and stock effect share a durable append, with existing request and stock-version uniqueness. Only the original actor and unchanged command can replay it. Count differences immediately adjust stock. Daily variance sums all count differences. Record known waste first to avoid counting the loss twice. No automatic waste inference, backdating, external reporting or live migration.
