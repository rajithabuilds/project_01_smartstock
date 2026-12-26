# SmartStock | PIS-001

For isolated sales acceptance see [Phase 5.5](PHASE55.md). For preparation see [Phase 5.4](PHASE54.md). Review [the restart checkpoint](PHASE-5-CHECKPOINT.md) before continuing.

Local restaurant inventory demo for synthetic data only. Phase 2 stabilisation was accepted in PR #1. Phase 5.2 adds authenticated staff access to the Phase 4 dashboard. The Phase 5.1 journal remains an isolated rehearsal.

## CEO startup for Phase 5.5 review

For a disposable walkthrough, skip the development commands and use **Isolated QA** below. Use Node 24 LTS, installed dependencies and the existing Windows MongoDB 8.2 executable. QA starts a disposable standalone. No development seed is needed.

Read [Phase 5.2 setup, access rules and acceptance](PHASE52.md) first. For this review use only the disposable QA commands. At the first interactive prompt choose a fresh synthetic password twice. Sign in as manager. No default password exists.

## Development startup (outside this review)

Use Node 24 LTS and npm with an existing standalone MongoDB listening only on 127.0.0.1:27017. From the project folder, install locked dependencies once with npm ci on a fresh checkout. For development run

~~~sh
npm run seed
npm run api
~~~

In a second terminal run npm run dev. Open http://127.0.0.1:5173 and check http://127.0.0.1:3000/api/health for ok=true, environment=dev and database=smartstock_dev. Stop each with Ctrl+C. The explicit seed adds only missing opening events for seed-1 through seed-6 in smartstock_dev. Running it again preserves edits and archives. There is no automatic seed or browser fallback.

## Isolated QA

Use separate terminals for `npm run qa` (API on 3001) and `npm run qa:ui` (UI on 5174). Open http://127.0.0.1:5174 and verify the QA heading. Check http://127.0.0.1:3001/api/health for environment qa and the exact database printed by the API. Each port is fixed. A failed start never switches to development. Stop on any startup error. Stop QA with Ctrl+C for cleanup. An abrupt exit can leave that disposable database behind. Each QA launch creates a new one. Never point tests at an existing database.

1. Sign in as manager. On a fresh QA run expect six products, 105 units, one low item at threshold 10, zero out of stock and zero menu units sold.
2. Filter Low Stock and search for FILLET. Click **▼ Use 1** once. Expect 104 globally without a dialog. Click **▲ Restock +1** once. Expect 105 without a dialog. History should show one Use (-1) and one Restock (+1).
3. Clear search, add a zero-stock sample and explicitly save threshold 0. Only the sample should match Low Stock. Edit it to 2 and leave the optional reason blank. Expect 107 total and no low rows. Select All Products and verify Manual stock adjustment in History. Rename it without changing stock. Verify no reason field appears and History shows Renamed with zero delta.
4. Reload. Expect zero sales, 107 units and saved threshold 0. Use the separate Phase 5.5 walkthrough to test recipe deductions on fresh synthetic stock.
5. Open the same edit in two windows. Save in one, then the other. Expect a conflict and reload prompt. Edit stock with a reason such as Physical count and verify that text in History. Choose Archive and cancel. Verify stock, history and version are unchanged. Choose Archive again and confirm without entering a reason. Verify the sample stays absent after refresh. History remains accessible by ID through the API.
6. Stop the QA API and reload. Expect an error without sample values. Never restart shared MongoDB for testing.

## Phase 4 controls and acceptance checks

- Use the pencil to edit, and the ellipsis for Movement history or Archive. Archive requires confirmation. Settings opens the saved threshold. The bell clears search and shows Low Stock. Inventory clears both filters. The two desktop search fields share one query.
- Counts cover all active products regardless of search. Low Stock includes zero. Out of Stock is the zero subset. In Stock means above threshold. Record sale opens Sales Management. Confirming a sale deducts its recipe ingredients and increases the all-time count of menu units sold. Product photos and last-updated times are unavailable in the list API. Event timestamps appear in history.
- On fresh QA with All Products selected, tap green ▲ ten times quickly, then red ▼ ten times on the same row. Expect the starting quantity and 20 distinct movements, newest first. Use Older to check the opening event. At zero, ▼ must disable. At the maximum safe integer, ▲ must disable.
- While saving, the selected quantity previews the ordered taps. Totals, filters and status stay at the last completed batch until the batch ends. Other inventory actions are disabled. Each tap has its own ID and expected version. A conflict, unavailable lock, uncertainty or failed refresh stops the queue. Review the confirmed count and cancelled taps. Retry save sends only the original journalled request. Reload and reconcile history before entering any cancelled taps again.
- Stay on the page until saving finishes. Only the in-flight request is journalled. Unsent taps are held in memory and cannot survive a forced close or crash. The browser may warn on navigation.
- Check desktop, tablet and 360px phone layouts with long names and large quantities. Verify no sideways scrolling, visible keyboard focus, Enter/Space activation, Escape dismissal, focus return and touch taps. On compact screens use the navigation button. Planned modules are labels only.

Run npm test, npm run lint and npm run build. Tests use Node's test runner, real loopback HTTP on an ephemeral port and a fresh UUID database with guarded cleanup. They simulate database read failure and restart the HTTP listener. Browser behaviour requires the manual checks above. npm run preview uses the same UI address after stopping Vite.

## Recovering an interrupted save

Use a current browser with local storage and Web Locks enabled. Before sending a mutation, the UI saves the method, path, body and original request ID under the verified environment, database and username. A browser lock serializes writes across windows. If storage or locking fails, the UI blocks submission. Use synthetic data only because the pending command is stored as plain text.

On reload, review the pending request and choose **Retry save**. The API replays the original receipt if the operation already committed. Other submissions remain blocked until confirmation or a definitive rejection. Timeouts, server failures and identity mismatches leave the command pending. An acknowledged save followed by a failed refresh requires only a reload. Do not clear site data, switch browsers or re-enter an uncertain operation as a new command. Recovery depends on the original browser storage.

For independent review, run `npm test`. The lost-receipt test discards successful creation and movement responses and reconstructs the client with the same storage. It checks event counts and simulates refresh failure. To check isolation manually, leave a QA edit open, stop and restart only the QA API, then submit from the old page. The new run must reject the stale database header. Reload to enter the new run and verify the six original rows. The old pending command stays scoped to the retired database and cannot be retried against its replacement.

## REST contract

Base http://127.0.0.1:3000/api for development or http://127.0.0.1:3001/api for QA. GET /health first and verify environment and database. Pin the returned database name in X-SmartStock-Database for every subsequent request. Missing or stale identity returns 412. Never transfer a command to a new QA run. Send JSON up to 8 KiB. POST /login with username and password after pinning the database. Include the returned token as a Bearer Authorization header on all remaining requests. Each inventory write including DELETE requires requestId (fresh UUID per intent, reused for identical retries) and expectedVersion (current integer, zero for creation or initial settings). Retry with the identical path, method and fields. Successful retries return the original snapshot. Fetch again for current state.

- GET /health pings MongoDB. GET /products lists active snapshots with id, name, stock, archived and version. GET /products/:id returns one.
- POST /products adds name and stock, returns 201. PATCH /products/:id changes name or stock or both. For stock changes, reason is optional and defaults to Manual stock adjustment. A name-only edit records Renamed. DELETE /products/:id archives permanently. Both return 200 with the resulting snapshot.
- POST /products/:id/movements accepts a signed nonzero integer delta. Negative movements default to Use and positive movements to Restock. The UI sends -1 or +1 immediately through the same recoverable save flow. Existing requests with explicit reasons remain valid. Returns the updated snapshot. GET the same path for all events including opening, edits and archive, newest first. Use ?limit=20 (1 to 100) and pass nextBeforeVersion as beforeVersion until null. Response contains items and nextBeforeVersion.
- GET /settings/inventory returns threshold and version, initially 10 and 0. PUT adds threshold to the write fields. Zero is allowed. Low means stock less than or equal to the saved threshold.
- Names must be nonblank. Omitted, empty or whitespace-only reasons select the default. Supplied values must be strings of at most 120 characters before trimming. Nonblank names and reasons are trimmed and must contain no control characters. Retry the original body exactly, including any supplied reason. Prior events remain unchanged. Quantities are safe whole numbers from 0 through 9007199254740991. JSON numbers use JavaScript precision. Dashboard totals use BigInt across all active products before filtering.
- Errors include 400 invalid input, 403 host/origin denied, 404 absent or archived, 409 version conflict or request reuse, 413 too large, 415 unsupported format and 503 unavailable. Reload on conflict. Retry uncertain saves with the same request ID.

## Architecture and limits

- 3.1 Express startup, guarded MongoDB connection and explicit seed. Optional local .env follows .env.example. Only the exact development URI and port shown are accepted. API and Vite bind IPv4 loopback. Use the numeric address. API checks Host and allows only the matching browser origin (127.0.0.1 on port 5173 for development or 5174 for QA). Local clients can omit Origin. The API authenticates staff. Other local processes with direct database access are outside its trust boundary. Keep secrets out of Vite and Git. Never expose these services publicly.
- 3.2 Each inventoryEvents insert stores productId (UUID or stable seed ID), version, requestId, request signature for API writes, type, name, stock and archived. Unique indexes on (productId ascending, version descending) and requestId arbitrate races. Latest version wins. Archives remain in history.
- 3.3 Each product event includes before, after, delta, reason and timestamp. Version orders events even if clocks change. One insert atomically records state and history. No cross-product transactions or tamper-proof audit guarantees.
- 3.4 React reads the API. Settings use reserved stream _settings with threshold, version, request metadata and timestamp. Phase 5.5 now uses recipe-based sales deductions.
- 3.5 Automated regression and integration tests plus manual review above. History grows indefinitely and listing groups all versions. Before scaling, back up and rehearse replay into a separate database, verify counts, IDs, versions, request uniqueness and balances, then compare a derived current-state projection against the log before switching reads. Phase 2 held no durable inventory to migrate. Never reseed as a reset.

[Phase 5.6 shopping, suppliers and receiving review](PHASE56.md)

[Phase 5.7 Food Safety review](PHASE57.md)

[Phase 5.8 daily reconciliation and reports review](PHASE58.md)

[Phase 5.9 recovery and CEO acceptance checklist](PHASE59.md)
