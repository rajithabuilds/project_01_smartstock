# SmartStock Phase 5.1 | Local acceptance

Base cac263d, branch development/pis-001-phase-5. This is a synthetic rehearsal.
Normal startup, Phase 4 storage, API routes, employee screens and one-tap controls
are unchanged. There is no switch to enable a migration in the running app.

## CEO acceptance

On the existing Windows workstation, open PowerShell in D:/Projects/smartstock.
Use the existing Node 24 installation, installed dependencies and MongoDB 8.2
binary in Program Files. No running MongoDB service is needed. Use a clean shell
without PORT or MONGODB_URI. Do not load .env or run the development, seed or QA scripts.

```powershell
git status -sb
node --test server/rehearsal/phase51.test.js
```

Check that each MongoDB process reports a verified PID and 127.0.0.1 port.
Expect zero failures. The test creates synthetic stock, checks the migrated
archive and settings, and asserts the following outcomes.

- Ten of 100 competing one-unit transfers succeed. Raw ends at zero and cooked
  at ten. Contenders resubmit with a fresh ID and next version only after a
  definite version conflict. An uncertain outcome always reuses its original ID.
- One hundred simultaneous copies of the same request return the same receipt
  and add one journal entry. A different payload with that ID fails.
- A single tap and a transfer cannot both take the last unit.
- Bad lines leave all balances and history unchanged. A malformed source
  signature leaves no published target.
- A discarded reply followed by abrupt child termination and a new MongoDB
  process on the same temporary directory preserves the operation. A separate
  fresh process restores a checked BSON backup and accepts a new transfer.
  A truncated backup and an internal sequence gap are rejected.

## Independent review

```powershell
npm.cmd test
npm.cmd run lint
npm.cmd run build
git diff --check cac263d HEAD
git diff --stat cac263d HEAD
```

The full suite includes Phase 4 HTTP, client, mutation and one-tap tests.
The HTTP fixtures use disposable processes with the Phase 4 unique indexes.
The rehearsal exercises the original Express routes over ephemeral loopback
HTTP against the journal adapter. New domain commands are internal only.
Review server/rehearsal/phase51.test.js for executable examples.

## Isolation and rollback

The test harness requires a Node test context, allocates a new temporary
directory and loopback port, excludes 27017, and verifies startup output,
PID, data path and standalone status before creating databases. Each fresh
database has a generated test UUID. Journal functions accept only handles
issued by this harness. Restart requires ownership by the current child.
There is no caller-supplied URI, source name, restore path or service control.
Tests stop only their children and remove their temporary directories on exit.

Rollback means stopping the rehearsal and discarding its synthetic output.
Validation failures leave an empty target. A caught import failure removes
the ready marker and journal from the exclusive disposable target. If the
process or storage fails during cleanup, discard the whole sandbox. Rerun the test
from scratch. If the runner itself is forcibly interrupted, verify the exact
child PID and temporary pis51- directory before manual cleanup. Never stop
the shared service or drop a development database. No Phase 4 rollback or
data restoration is required. For source rollback, review and revert only
these local Phase 5.1 commits in reverse order under change control.

## Phase 4 compatibility checks

The rehearsal rejects unpaired UTF-16 surrogates in decoded commands before
BSON serialization. Valid Unicode, including supplementary characters, must
survive reopen and replay. Migration checks static route segments without
case sensitivity, permits one trailing slash and decodes the product ID once
for an exact case-sensitive comparison. Replay still requires the original
signature, including its original path spelling.

The importer recomputes opening, archive, rename, use, restock and adjustment
reasons from the signed body and prior state. Custom movement and adjustment
reasons are trimmed. Rename-only edits always record Renamed. Seed openings
must record Opening balance. Tests alter each reason and inject a partial
ordered write to verify rejection and cleanup.

## Design and limits

- Register raw and cooked products separately, each with its own generated ID,
  version and safe nonnegative integer balance. Base units are pieces, g and mL.
  Decimal strings for kg and L convert exactly using integer arithmetic.
  Reject fractional base units, overflow and incompatible dimensions.
  Legacy products and ordinary Phase 4 creations start unknown. Classification
  is explicit, versioned and one-time, preserving the numeric quantity.
- Transfers consume raw and credit cooked in one command. Each product appears
  once, with a signed base-unit delta and expected version. No yield is inferred.
  Presets and custom batches can later supply the same lines. Typed delivery,
  sale, waste and adjustment effects retain timestamps, before, delta and after
  for later reconciliation. No daily close, recipes, sales UI or integrations.
- The source must be a quiescent synthetic fixture. Migration copies complete
  original events, including IDs, timestamps, request signatures and settings,
  in product/version order. That order preserves per-product history and does
  not imply original cross-product chronology. Initialization validates entries,
  builds the unique request index and verifies the copy before marking it ready.
- Each operation inserts one document with all effects. The unique numeric
  _id is the next sequence after the verified prefix. On collision the writer
  rereads the prefix and rechecks versions and replay identity. Settings and
  single-product writes use the same log. No secondary balance writes exist.
  Domain signatures use sorted JSON keys and ordered lines. Phase 4 keeps its
  existing signature format. These are idempotency checks, not authentication.
  Acknowledgement requires w=1 and journaling. Replays flush the isolated
  standalone before returning an observed receipt.
- Recovery rebuilds state and request history from the log. The backup is a
  small in-memory BSON snapshot with a separate SHA-256 checksum, taken with
  writers idle. The checksum detects accidental damage. It does not protect
  against an attacker replacing both values. No external high-water mark
  detects deletion of an otherwise valid tail. Full replay, global sequencing,
  replay flushes and in-memory backups are suitable only for small rehearsals.
  Production scale, actual data compatibility, live cutover, real backup
  retention, browser interaction and independent sign-off remain unverified.
