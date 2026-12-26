# SmartStock Phase 5.9 | Recovery and CEO acceptance

## Review status

Architecture and QA independently approved 8b384fa for development. Shane approved 5.9 on 26 December 2026. QA reported 93/93 regression, 17/17 rehearsal, 6/6 recovery, lint, build and responsive browser checks passed. Synthetic previous-day balances survived restart. Natural midnight rollover and physical touch remain unverified. Historical rehearsal cause unknown. Medium risk accepted for development only. Live migration blocked pending separate investigation, rollback verification and approval. Await CEO acceptance. No merge or release.

### Historical Phase 5.1 investigation

One earlier failure was reported for the suite “isolated migration, concurrency, restart and recovery”. The original failing subtest, error, stack, commit and run conditions were not captured in the engineering or QA evidence available. QA reported a retained 54/54 suite and five 17/17 repeats at aa36ebe. Those are QA's findings. No original failure can be attributed to that commit.

Engineering inspected the preserved logs and reran the focused rehearsal once, then exercised it inside the parallel regression suite. Both runs froze and imported 9 synthetic source rows and retained next sequence 38 across restart. The focused run passed 17/17. The complete suite passed 93/93. The dedicated recovery exercise passed 6/6. Lint and production build passed.

**Finding — cause undetermined.** A port allocation race between releasing an ephemeral socket and starting MongoDB, startup contention, or an assertion in the concurrent exercise are possible explanations only. No evidence selects one. The harness previously discarded stderr and the startup tail, and HTTP assertions omitted request context. It now records bounded startup output, PID, port, elapsed time, termination details, HTTP method/path/status, import counts and restart sequence. Shutdown waits for stream closure. No data integrity failure was reproduced. Keep the risk open for explicit disposition before final acceptance and any live migration.

For recurrence, preserve the first failing output before rerunning. Record commit, dirty status, local time and zone, OS, Node and MongoDB versions, free disk and occupied ports. Identify the first failed child test, stack, server exit details and last completed stage. Compare the same commit in isolation and under the original concurrency. Do not silently retry or weaken assertions. Keep logs private under new filenames outside Git. Never include credentials, snapshots or business records.

## Independent verification

Use a clean development/pis-001-phase-5 checkout and the installed Windows Node and MongoDB 8.2 tools. Leave PORT and MONGODB_URI unset. Never start development services, seed an existing database, or stop another person's process. Automated tests use new local temporary directories and dynamically assigned ports. Preserve the exit status of each command and all output.

```powershell
git status -sb
node --test --test-reporter=tap server/rehearsal/phase51.test.js
node --test --test-reporter=tap server/rehearsal/recovery.test.js
npm.cmd test
npm.cmd run lint
npm.cmd run build
```

Architecture should inspect the disposable ownership checks, empty-target restriction, session exclusion, unique stock claims, failed-copy cleanup, readback and audit recovery. QA should verify the automated failure injections and the browser checklist below. Resolve critical and high findings before acceptance.

### Recovery boundaries

- The Phase 5.1 legacy journal and the Phase 5.2–5.8 application store are distinct. The new exercise uses an offline BSON snapshot of employees, restaurant, planning, approvals, activity and inventoryEvents, including settings, receipts, safety and reconciliation. Only owned disposable databases qualify. No recovery API or production backup job is provided.
- Stop writers first. Two matching reads check stability but cannot guarantee isolation with active writers. A separate SHA-256 checksum detects accidental damage. The snapshot contains sensitive password verifiers and stays in memory. It is neither encrypted nor independently authenticated. Missing valid tails, coordinated changes and all business semantics cannot be detected. Retention, production sizing and off-site recovery are unverified.
- Login creation, logout revocation and permission middleware denials retain pending audit entries on the session until publication. Logout expires the session immediately. Cleanup skips undelivered entries. Startup and Activity retry by event ID. Snapshot refuses outstanding session events until reconciled. Failed logins write directly to activity. Database outages can prevent logging, and not every route-specific refusal uses the permission middleware.
- A normal restart preserves valid unexpired sessions. Restore excludes sessions and requires fresh authentication. The exercise verifies employee permissions, settings, approvals, prior activity, planning, batch, sale, receipt, safety and report history, duplicate replay, and subsequent writes. It rejects a damaged stock chain and checksum, occupied and foreign targets, and competing restores to the same handle. An injected partial insert is cleaned up. After an actual process crash discard the incomplete disposable target and start fresh. No live rollback is attempted.
- Login limits are shared by one API process, 20 attempts per rolling minute and 3 simultaneous password checks. Restart resets them. There is no distributed throttle or per-account protection. Use a single trusted local API. Offline logout cannot guarantee remote revocation. Browser pending requests are scoped to the original database and employee. Never copy them into a restored database.

## CEO acceptance checklist

Use only a fresh QA instance when 3001 and 5174 are free. Run `npm run qa` with a unique synthetic manager password and `npm run qa:ui` separately. Verify the QA badge at http://127.0.0.1:5174 and match the disposable database shown by the QA terminal and http://127.0.0.1:3001/api/health. Stop only these processes when done. Each new QA launch starts clean.

- [ ] Verify branch and reviewed commit, the two independent verdicts and all test outcomes. Record the disposition of the historical failure. No current sign-off is implied.
- [ ] Test manager and restricted staff in separate private windows. Check restaurant settings, thresholds, approval decisions, denial visibility, failed login privacy, sign-out and revoked access.
- [ ] Link raw grams and cooked pieces to distinct synthetic products. Create a recipe and menu item. Verify scaling, incompatible-unit rejection and history after edits.
- [ ] Start with 30 g raw and 20 cooked pieces. Order 20 g and receive 10 g. Confirm 40 g raw, 10 g outstanding and no duplicate increase on repeated delivery reference. Ordering is local only.
- [ ] Prepare using 5 g raw for 2 actual cooked pieces. Sell one piece. Confirm 35 g raw and 21 pieces. Verify the sales metric counts menu units. Test shortages, simultaneous writes and replay without duplicate effects.
- [ ] Fail a food safety reading, record corrective action and pass a recheck. Check history and unchanged inventory. Staff apply their own site limits.
- [ ] Record 2 g waste then count 32 g. Expected raw stock before count is 33 g, variance −1 g and remaining 32 g. Confirm reasons, attribution and the signed report totals.
- [ ] **Previous-day browser scenario.** Select yesterday in Reports & Analysis and verify the date, read-only controls and return to Today. A new same-day QA database should show no prior stock. For a populated test, retain the same disposable instance across restaurant-local midnight, sign in again if needed, and compare yesterday's closing 32 g and 21 pieces with today's opening. Record a current-day movement and verify yesterday stays unchanged. Leave the computer clock and restaurant zone unchanged. Historical grouping uses the current site zone. Automated Auckland daylight-saving checks do not replace this browser check.
- [ ] Check desktop and 360px layouts, keyboard navigation, focus return, Escape and long labels. Record actual viewport/device coverage. Physical mobile testing remains unverified.
- [ ] Review PHASE52.md through PHASE58.md for detailed workflows and limitations. Reports scan full history and remain live. Safety and ordering require human input. Record outstanding issues, owner and decision. Obtain explicit CEO acceptance before any later release decision.
