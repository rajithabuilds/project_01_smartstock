# Phase 5.7 | Food Safety

## Independent review

Use development/pis-001-phase-5 and a fresh disposable QA environment only. Leave PORT and MONGODB_URI unset. Preserve prior QA copies. Run `node --test server/safety.test.js`, `npm test`, `npm run lint` and `npm run build`. Keep unique logs outside Git.

1. Start `npm run qa` with a synthetic manager password and `npm run qa:ui` separately. Confirm QA at http://127.0.0.1:5174 and verify the disposable database against http://127.0.0.1:3001/api/health.
2. Open Food Safety in desktop and 360px navigation. Check scrolling, keyboard focus, Escape and long names. Record a synthetic cleaning observation and a negative freezer reading. No result is preselected.
3. Fail a demo fridge check. Require corrective action and verify it appears under Awaiting recheck. Fail another recheck and then pass. Check all three entries remain linked in history after reload. Check Activity and unchanged inventory.
4. Race rechecks from two windows. Only one revision should save. Reopen after conflict. Simulated lost acknowledgement, pagination and disposable database restart are covered in the focused suite.
5. Verify a staff member with Record food safety checks can record and review team observations but only see their own attribution. View team activity permits named read access. Audit alone cannot write. Without either permission the section is hidden and access denied. Stop both QA processes with Ctrl+C.

## Behaviour and limits

Staff assess pass or fail using the site's plan. No regulatory limits are assumed. Cold storage, freezer, cooking, cooling, reheating, hot holding and delivery take Celsius readings with up to two decimal places. Cleaning, hygiene and other checks take observations. Time is the server recording time. Failed checks always require an action and stay open until a passing recheck. History pages contain 20 records. The open list is unpaged.

GET and POST /api/safety use authenticated, database-scoped requests. Each immutable inventoryEvents entry includes the result, action, employee, time, request signature and revision. Empty effects exclude it from stock. The existing unique request and product/version indexes protect retries and competing rechecks. Rechecks preserve subject and kind. The browser retains unresolved commands until confirmed or definitively rejected. Retry the original command after uncertain saves. Separate new check IDs represent distinct observations.

Manual records only. No sensor integrations, automatic compliance verdicts, scheduled notifications or stock adjustments.
