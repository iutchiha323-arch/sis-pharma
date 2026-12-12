# SIS PHARMA - Architecture (Stage 1)

## Repository layout
- packages/core: pure business logic (TypeScript, no UI, no DB). Unit-tested with Vitest.
- docs/SPEC.md: master requirements v2.1 (condensed).
- .github/workflows/ci.yml: CI (install, typecheck, test).

## Decisions
- Package manager: pnpm 9 workspaces. Node >= 22.
- TypeScript strict mode, shared tsconfig.base.json.
- Business logic lives in packages/core and is platform-independent.
- Logging: injectable logger in packages/core (no secrets in log context).
- Environment: .env.example only; real .env files are git-ignored.
- Central server (FastAPI/PostgreSQL) is deferred to Stage 13 per spec; the local app comes first.
- App shells (Expo / React Native, Tauri) are deferred to Stage 3, and Tauri until SQLCipher compatibility is validated (Stage 2).
- Dependency verification (maintenance, license, compatibility) is done per dependency when it is introduced, starting in Stage 2.

## Stage status
- Stage 1: foundation complete: workspace, strict TypeScript, CI, logging, FEFO allocation with unit tests.
- Stage 2.1: database architecture draft in docs/db/DATABASE-ARCHITECTURE.md (pending owner approval).
- Not implemented: database, security, UI, backend, sync, licensing.

## Stage 2.2 — schema (pending owner review)
- packages/db/schema/0001_initial.sql: groups A+B+C. Tests: packages/db/test (node:sqlite, unencrypted).
- Every connection must set: foreign_keys=ON, recursive_triggers=ON (plus WAL, synchronous=FULL for files).
- Owner approved 2.1 by requesting 2.2: UUIDv7, integer money, A+B+C only. No default currency.
- Deviation: purchase invoice_no is unique per supplier, not per pharmacy.
- Not enforced by the schema (service layer): header totals vs lines, balance/movement updates, return amounts, role checks.
- Not covered yet: purchase orders / partial receiving, items without an expiry date.
- No migration runner (2.3), no encryption (2.5), no audit HMAC columns (2.8).

## Stage 2.3 — migrations (pending owner review)
- Add schema/NNNN_name.sql (optional .down.sql), then: pnpm --filter @sis/db gen. Never edit an applied file.
- One transaction per migration; rollback only where a .down.sql exists (0001 has none: it would destroy data).
- Checksum detects accidental edits only, it is not tamper protection.
- Not covered: table rebuilds needing foreign_keys=OFF, pre-migration backup (Stage 9),
  verification on the real Android/Windows drivers (2.4 / 2.5).

## Stage 2.4 — storage adapter (pending owner review)
- All data access goes through openStorage(); UI code must never receive the SqlDriver.
  This is a code convention plus package exports, not a security boundary.
- Pharmacy scope is applied to every query; password_hash and token_hash are never returned.
- Not yet provided: Android/Windows drivers (chosen with SQLCipher in 2.5), password verification
  access (2.6), permission checks (2.7), audit writing (2.8). Tests use node:sqlite only.
- No joins/aggregates yet: add named methods in this layer when a feature needs them.

## Stage 2.5 — SQLCipher (NOT COMPLETE)
- Android: expo-sqlite with useSQLCipher, random 256-bit raw key in expo-secure-store, fails closed.
- Pending: production APK build and all checks passing on a real device, including after reboot.
- Pending: Windows (desktop framework not chosen/tested).
- Web: no equivalent guarantee.
- Limitation: losing the key (uninstall, clear data, new phone) makes the database unreadable.
  No recovery exists until backup/restore (Stage 9).

## Stage 2.6.3 — Argon2id on Android (NOT VERIFIED ON DEVICE)
- `Argon2idEngine` (2.6.2) is implemented by the Kotlin module `SisArgon2` through `createNativeEngine`.
- @sis/core now exports `.ts` paths (same convention as @sis/db) so Metro can bundle it.
- Pending: APK build, then the three Argon2 lines on the verification screen must pass on a device.
- Pending: measure the hashing time and decide whether DEFAULT_PARAMS need to change.
- Not covered: web and Windows engines (stage 3).

## Stage 2.6.4 — first owner account
- `Storage.setupFirstOwner`: pharmacy + first user + `owner` role + link in ONE transaction; refuses if any user exists.
  `Storage.hasAnyUser` tells the app whether to show first-run setup or login.
- `createFirstOwner` (@sis/core) validates and normalizes the input, hashes the password with the injected Argon2id engine,
  and passes only the hash down. Currency has no default. The first user has `created_by = NULL` (system setup).
- The `owner` role has NO permissions yet: they are defined in 2.7.1. Until then the role is only a marker.
- Not covered: the setup screen (3.5), login (2.6.5), password recovery for a forgotten owner password.

## Stage 2.6.5 — login service
- `authenticate` (@sis/core) checks username + password only. It returns the user or a reason; it opens NO session (2.6.7)
  and counts NO failed attempts (2.6.6).
- Wrong password, unknown user and empty input all return `invalid_credentials`. An unknown user still costs one full
  Argon2id computation (decoy hash with the current parameters), so timing does not reveal which usernames exist.
- `account_disabled` / `account_locked` are shown only after the correct password.
- Storage or engine problems throw `LoginError("login_unavailable")`: they are never reported as a wrong password.
- A correct login with a hash made with older settings upgrades the hash; a failed upgrade does not block the login.
- `Storage.findUserForLogin` is the only way a password hash leaves the storage layer. Only the login service may call it.
- Not covered: lockout after failures (2.6.6), sessions (2.6.7), audit of attempts (2.8), the login screen (3.5).

## Stage 2.7.1 — roles and permissions (definitions only)
- `packages/core/src/permissions.ts`: the permission catalog (`module.action` codes), six default roles
  (`owner`, `manager`, `pharmacist`, `cashier`, `storekeeper`, `accountant`) and `DEFAULT_ACCESS_CATALOG`.
  Role names and permission codes are stable identifiers: never rename them. Arabic labels in the UI come in 3.x.
- `Storage.installAccessControl(pharmacyId, catalog)`: idempotent, ONE transaction. Permissions are shared;
  roles and links belong to one pharmacy. A new role gets its permissions once. An existing role is left as the owner
  edited it. Only `owner` (marked `alwaysComplete`) receives every missing permission, so it never lacks a new one.
  Nothing is removed or reduced. `setupFirstOwner` installs the catalog in the same transaction (the owner role is no longer empty).
- `signIn` (mobile) calls `ensureAccessControl`, so databases created before 2.7.1 get their permissions at the next login.
- Owner-only by design: creating/editing/disabling users, assigning roles, editing roles, license activation,
  restoring a backup, closing accounting periods. The manager has everything else. Owner decision needed: should a manager add staff?
- Enforcement came in 2.7.2 (below); the dedicated attack tests are 2.7.3. `hasPermission` stays a pure helper. No screen for roles (3.x / 4.1). A new permission added in a later version
  reaches the owner automatically but must be given to other existing roles by the owner (or by a later migration).
- Verification: unit tests in core and node:sqlite tests in db. Not run on a real device.

## Stage 2.7.2 — permissions enforced in the storage layer
- `Storage.read` / `transaction` now need to know who is calling. `Scope.userId` = a person: inside the SAME transaction the layer checks
  the user exists in that pharmacy and is `active`, loads the permissions of the user's `active` roles, and applies `access-policy.ts`.
  `Scope.system: true` = work not done for a person (first-run setup, internal steps, tests): no permission checks, pharmacy scope still applies.
  A scope with neither is refused with `StorageError("forbidden")`. UI code must never set `system`. This is a code convention, like the rest of 2.4.
- `packages/db/src/access-policy.ts` (data only): per table, which permissions read it, which write it (insert/update/remove), and extras:
  `own` (a reader without the "see all" permission gets only own rows: own user row, own role links, own shifts, own sales and their lines/returns/payments),
  `hide` (`purchase_price`, `unit_cost` are not returned and cannot be filtered or sorted on without `products.view_cost`),
  `guards` (a discount needs `sales.discount`, voiding needs `sales.void`/`purchases.void`, changing a user's status needs `users.disable`).
- DEFAULT DENY: a table with no entry, and tables with an empty entry (`user_sessions`, `login_attempts`, writes to `permissions`, `audit_events`, `devices`),
  are closed to every user, the owner included. A test fails when a migration adds a table without an entry.
- Errors: `StorageError("forbidden")` with `.permission` = the missing code. A refused step rolls the whole transaction back, even if the callback caught it.
- `tx.can(code)` / `tx.require(code)` (also on `read`): for business operations (4.x) to check the specific permission before they start.
  `Storage.permissionsOf(pharmacyId, userId)`: the set a user holds now (for showing or hiding buttons only).
- Named methods of this layer (login lookup, sessions, `replacePasswordHash`, `installAccessControl`, `setupFirstOwner`) are their own authority and do not take a user.
- Changes to roles, links, status of a user or a role apply on the next call: nothing is cached.
- LIMITS (honest): table-level only. A table is writable by every permission of an operation that legitimately writes it
  (e.g. `customers` by `customers.manage` and by `sales.create`), so a cashier can edit a customer's row through a raw transaction;
  the exact per-operation rules belong to the services of stage 4. Row limits ("own") are applied to reads only, not to writes.
  The policy is a reasonable first mapping: the owner should review it (see the list of questions in the task report).
  No audit of refusals yet (2.8). Not run on a real device (node:sqlite only).

## Stage 2.8.1 — audit HMAC columns (columns only)
- Migration `0003_audit_hmac_columns`: `audit_events` gains `prev_hmac`, `hmac` (lowercase hex, exactly 64 characters, HMAC-SHA-256)
  and `hmac_version` (integer >= 1, so the signing key can be rotated). All three are nullable; malformed values are refused by CHECK.
- Nothing computes or writes the HMAC yet (2.8.2) and nothing verifies the chain (2.8.3). The key itself belongs to 2.9.1.
- Rows written before 0003 keep NULL: the table is append-only, so they cannot be back-filled. Task 2.8.3 must treat NULL rows
  before the first signed row as "legacy, unsigned", and a NULL row after a signed one as tampering.
- 0003 has NO down script on purpose: dropping the columns would erase the integrity chain. `rollbackTo` refuses to cross it.
- The old migrator test "rollback works only where a down script exists" now rolls back to the last real migration instead of version 1.
- Not decided here (2.8.2): whether new rows must be signed (NOT NULL / trigger) and whether the database itself checks the link to the previous row.
- Verification: node:sqlite tests only (`packages/db/test/audit-hmac-columns.test.ts`). Not run on a real device.

## Stage 2.8.2 — split into sub-tasks (one per conversation, in this order)
Goal of 2.8.2: every audit event is written INSIDE the transaction of the operation it describes, signed and chained with HMAC-SHA-256.
- 2.8.2.1 HMAC-SHA-256 in `@sis/core` (`hmac.ts`, RFC 4231 vectors). No key storage, no database. DONE when this section was added.
- 2.8.2.2 In `@sis/db`: the canonical text of an audit row (fixed field order, length-prefixed, NULL distinct from empty) and the `AuditSigner` interface (`version`, `sign(text)`). Pure, tested. DONE: `audit-canonical.ts` (`canonicalAuditText`, `AuditSigner`, `signAuditRow`). Text tag `sis-audit/1`; each text field is `S<utf8 bytes>:<value>`, NULL is `N`, integers are `I<n>;`. Signed: every column except `hmac` and `row_version`. Lone surrogates and bad fields are refused (`invalid`).
- 2.8.2.3 `tx.audit(...)` on `Transaction`: next `seq`, `prev_hmac` from the last row, `hmac`, `hmac_version`, written in the caller's transaction (rollback removes it). `StorageOptions.audit` carries the signer. DONE: `audit-event.ts` (`normalizeAuditEvent`) and `appendAudit` in `storage.ts`; `tx.audit({ action, entityType?, entityId?, outcome?, metadata? })` returns `{ id, seq, hmac }`; user, device and time come from the scope and the clock. A generic `tx.insert("audit_events")` is now refused ("use tx.audit"). A chain whose last row is unsigned after a signed one is refused (`rule`: `audit_chain_broken`); unsigned legacy rows are continued with `prev_hmac` null. Tests: `packages/db/test/audit-write.test.ts`.
- 2.8.2.4 Refusals and failures: a `forbidden` or failed operation writes an event with outcome `denied`/`failure` in a separate transaction AFTER the rollback. DONE: `recordRefusal` in `storage.ts`. Default actions `access.denied` / `operation.failed`, or the optional third argument of `transaction`/`read` (`AuditOperation`). Metadata: `code`, `permission`, `table`, `step` only. Reads record refusals only. Anonymous calls and named methods are not recorded here. If recording fails, the original error is still thrown and `StorageOptions.onAuditFailure` is told. Tests: `packages/db/test/audit-refusals.test.ts`.
- 2.8.2.5 The named storage methods write their own events (first-owner setup, access install, sessions, password hash replace, login attempts). 2.8.2.5 sub-tasks: .1 DONE: `audit-named.ts` (`NAMED_AUDIT_ACTIONS` and the builders `ownerSetupEvent`, `accessInstallEvent`, `sessionCreateEvent`, `sessionRevokeEvent`, `sessionRevokeAllEvent`, `passwordReplaceEvent`, `loginAttemptEvent`; pure, counts and ids only, never secrets; tests `audit-named.test.ts`). .2 DONE: `setupFirstOwner` writes ONE `owner.setup` event (counts of the access install inside it, new owner as actor) and `installAccessControl` writes `access.install` (no user), both inside their own transaction through `appendAudit`, so a failed event rolls the whole operation back; written only when `StorageOptions.audit` is set; tests added to `owner-setup.test.ts`. .3 DONE: `createSession`, `revokeSession`, `revokeUserSessions` write `session.create` / `session.revoke` / `session.revoke_all` in their own transaction (`inOwnTransaction`). .4 DONE: `recordLoginAttempt` writes `login.succeeded` / `login.failed`; a refusal is recorded after the rollback. .5 DONE: `replacePasswordHash` now writes `password.replace` in its own transaction (it was the one named method still missing); `packages/db/test/audit-end-to-end.test.ts` proves for every named method that the event is written, that it rolls back together with the operation (disk full and broken signer), that `seq`/`prev_hmac`/`hmac` form one unbroken chain per pharmacy (also under concurrent calls), and that no secret reaches an event.
- 2.8.2.6 Migration 0004: a trigger that refuses an unsigned row or a row whose `prev_hmac` is not the previous row's `hmac`. Decided here: new rows MUST be signed. DONE (.1 to .5): `0004_audit_chain_guard` has two INSERT triggers, `audit_events_require_signature` (`audit_unsigned`) and `audit_events_require_chain` (`audit_chain_broken`, per-pharmacy seq and prev_hmac); `errors.ts` maps both to `rule`; tests `audit-signature-guard`, `audit-chain-guard`, `audit-chain-storage`, `audit-chain-attacks`; details in `docs/db/DATABASE-ARCHITECTURE.md` section 14. The value of `hmac` is NOT checked by the database (2.8.3).
- 2.8.2.7 Wire the signer into `apps/mobile` (temporary key source until 2.9.1) and update this document. DONE: `openAppStorage` (`apps/mobile/src/database.ts`) now opens the database with `StorageOptions.audit`, so every named method and every `tx.audit()` in the app writes signed, chained rows. The signing key is a SEPARATE random 32-byte key (64 lowercase hex), created on first run and kept in SecureStore under `auditkey.<database name>` (the database key stays under `dbkey.<name>`); `hmac_version` is 1 (`AUDIT_SIGNER_VERSION` in `apps/mobile/src/audit-signer.ts`). The key logic is in `@sis/db` `audit-key.ts` (`loadAuditKey`, `hasSignedAuditRows`, `AuditKeyError`): a stored key of the wrong format is refused and never replaced (`key_invalid`); if no key is stored but signed rows exist it refuses to create a new one (`key_missing`, the app does not open), because those rows could never be verified; two first calls at the same moment create one key. `onAuditFailure` logs only the error code. The verify screen (`apps/mobile/src/verify.ts`) has one new check: two `tx.audit()` calls on the device must return 64-hex HMACs and consecutive `seq` (this also runs the 0004 triggers on SQLite for Android with SQLCipher for the first time). Tests: `packages/db/test/audit-key.test.ts`. Not run on a real device until the APK is built (3.6, 3.7). The key's final protection is 2.9.1. Stage 2.8.2 is complete; next is 2.8.3 (verifying the chain).
Rules for all: the key never reaches a log, an error message or a database row. Verification of the chain is 2.8.3, not here.

## Stage 2.8.3 — split into sub-tasks (one per conversation, in this order)
Goal of 2.8.3: detect modification, deletion and reordering of audit rows by checking the signed chain.
- 2.8.3.1 Pure checker in `@sis/db` (`audit-verify.ts`, `verifyAuditChain(rows, signers, { pharmacyId, start?, maxIssues? })`). DONE. Input: the rows of ONE pharmacy, oldest first, plus one signer per `hmacVersion`. It recomputes every HMAC from the stored fields, checks `prev_hmac` links and `seq` continuity, and returns a report (`ok`, counts, `issues`, `issuesTotal`, `next`). Finding codes: `wrong_pharmacy`, `row_malformed`, `seq_gap`, `seq_out_of_order`, `unsigned_after_signed`, `hmac_malformed`, `unknown_key_version`, `prev_hmac_mismatch`, `hmac_invalid`; each finding has only the code, `seq` and `id`, never a field value. A tampered row is a finding, never an exception; wrong arguments or a failing signer throw `StorageError("invalid")` without the key. Old unsigned rows are accepted only before the first signed row. After a bad row the next row is compared with what is STORED, so one change gives one local finding. `next` lets 2.8.3.2 check in batches with the same result as one pass. Tests: `packages/db/test/audit-verify.test.ts` (including rows written by `tx.audit()` and then edited and deleted in the database file).
- 2.8.3.2 DONE: `storage.verifyAuditChain(scope, { batchSize?, maxIssues? })` (`storage.ts`). Needs `audit.view` (or a system scope); a refusal is recorded as `denied`. Reads in batches of `seq` (default 500, 1..1000), each batch in its own short read, so the log is never held in memory. Signers: `StorageOptions.audit` (current) plus `auditVerifiers` (older versions, never used to write); a row whose `hmac_version` has no signer is `unknown_key_version`. Result `AuditVerification`: `ok`, `checkpoint`, `checked`, `signed`, `unsigned`, `issuesTotal`, `firstIssue`, `issues`, `lastSeq`, `lastHmac`; it never contains a field value or a key. Tests: `audit-verify-storage.test.ts`.
- 2.8.3.3 DONE (decision taken): the checkpoint (`seq:hmac` of the last row, `audit-checkpoint.ts`) is kept OUTSIDE the database file, one value per pharmacy (`StorageOptions.auditCheckpoints`). It is written after every COMMITTED transaction that appended an audit row, never lowered, never repaired if damaged, and it does not move over a history that disagrees with it. `verifyAuditChain` compares it and reports `checkpoint`: `unavailable` (no store), `none`, `created`, `match`, `tail_missing` (rows cut off the end), `mismatch` (history replaced), `unreadable`. `ok` is false for the last three. A broken chain is never blessed. Tests: `audit-checkpoint.test.ts`.
- 2.8.3.4 DONE: attack tests across the storage layer, `packages/db/test/audit-attacks-storage.test.ts` (27 tests): a change to every signed column, deletion (first, middle, range, last, all), forged rows (wrong key, made-up hmac, unknown version, unsigned), tail replaced with the wrong or the right key, all signatures stripped, reordering, opening with another key or version, key rotation. Limits written as `KNOWN LIMIT` tests: `row_version` is not signed; whoever holds the signing key AND can rewrite the checkpoint store can replace the end of the log; an emptied checkpoint store forgets an earlier cut. Both are for 2.9.1 to keep out of reach.
- 2.8.3.5 DONE: `openAppStorage` (`apps/mobile/src/database.ts`) passes `auditCheckpoints`: SecureStore (Keystore-backed) under `auditcp.<database name>.<pharmacy id>` (`createKeyedCheckpointStore` and `auditCheckpointKey` in `@sis/db`, tested in `audit-checkpoint-store.test.ts`). The verify screen has two new device checks: the whole chain verifies (signatures, links, seq) and the checkpoint in SecureStore equals the last row. Not run on a real device until the APK is built (3.6, 3.7). Stage 2.8.3 is complete, so stage 2.8 is complete; next is 2.9.1 (keys and secrets in safe storage), which must also keep the signing key and the checkpoint store out of the same reach.
Known limits of 2.8.3.1, by design: removal from the END of the chain is not detected here (2.8.3.3); whoever holds the signing key can re-sign a rewritten history (key protection is 2.9.1).
- 2.9.1.1 DONE (decision, no code): every secret on the device is listed with who creates it, who reads it and what happens when it is lost, and the design of the secret vault is decided in `docs/security/SECRETS-INVENTORY.md`. Four items in SecureStore today: `dbkey.<db>`, `auditkey.<db>`, `auditcp.<db>.<pharmacy>` (not secret, integrity-critical) and `sis.session`; their names never change. The vault goes in `@sis/db` (2.9.1.2), the app moves onto it in 2.9.1.3, failure and leak tests come in 2.9.1.4. Known limit kept honest: the signing key and the checkpoint share one store, so only an off-device anchor (9.9 / 13) fully closes it.
- 2.9.1.2 DONE: `packages/db/src/secret-vault.ts`, a pure secret vault (exported from `@sis/db`). `secretName(ref)` is the only place that builds the names of the four secrets (`dbkey.<db>`, `auditkey.<db>`, `auditcp.<db>.<pharmacy>`, `sis.session`, identical to the ones in use); `isValidSecretValue(kind, value)` checks the exact format; `createSecretVault(rawStore)` gives `get`/`set`/`delete`. A damaged stored value is refused (`invalid_value`) and never replaced; `set` writes then reads back; a database key or audit key is never overwritten or deleted through it (`already_exists`, `not_allowed`); errors carry one of six codes and no value, name or platform message. Nothing uses it yet: moving `database.ts`, the audit key, the checkpoints and the session token onto it is 2.9.1.3. Tests: `packages/db/test/secret-vault.test.ts` (21 tests, Node).
- 2.9.1.3 DONE: the app now keeps and reads every secret through the vault. `apps/mobile/src/secret-store.ts` is the only file that imports `expo-secure-store` (`appVault` for secrets, `deviceStore` for the non-secret `verify.pharmacy` of the verify screen). `openAppStorage` uses `vaultKeyStore` (database key, audit key) and `vaultCheckpointStore` (checkpoints); `session.ts` uses `appVault` and `readSessionToken`. The four names are unchanged, so an installed app opens as before (proved in Node by `packages/db/test/secret-vault-adapters.test.ts`: an old checkpoint is continued, an old database key and audit key are found and not rewritten, `key_missing` and `key_invalid` behave as before). A damaged stored checkpoint now makes `get` throw: status `unreadable`, never overwritten, reported by `onAuditFailure` as a code. New device check on the verify screen: both keys are in the vault under their usual names. Not run on a real device until the APK is built (3.6, 3.7). Next: 2.9.1.4 (loss and damage cases, leak scan).
- 2.9.1.4 DONE: loss and damage cases and the leak scan. Tests (Node): `packages/db/test/secret-failure-policy.test.ts` (15 tests, one per row of section 7 of `docs/security/SECRETS-INVENTORY.md`: database key missing / damaged / wrong, audit key missing with and without signed rows, checkpoint missing / damaged / failing store (the operation still commits), session token missing / damaged / failing store, a store that fails or loses a NEW key (no database is created with a key nobody kept; a store that cannot be read is never taken for "no key")) and `packages/db/test/secret-leak-scan.test.ts` (12 tests). A (code): nothing but `secret-store.ts` uses SecureStore, secret names are built only in `secret-vault.ts`, no key / token / password literal in shipped source, no private key or service token anywhere in the repository, the only console call is `database.ts` printing an error code. B (repository): no `.env`, keystore or `.db` tracked by git (skipped outside a git checkout), `.gitignore` and `.env.example` checked. C (runtime): every failure of the vault, the database key, the audit key, the checkpoint and the session token is forced with real-looking secrets, and neither an error (message, stack, JSON) nor anything printed shows a value or a secret name; the database file holds no key and no session token, only the token's hash. Device: `apps/mobile/src/verify-secrets.ts` adds 3 checks to the verify screen on a scratch name (`sis-verify-policy.db`, removed afterwards): a damaged database key is refused and kept, a missing key is not replaced, a damaged checkpoint is refused and kept. Limits: the code scan is textual (regular expressions), not a proof; it does not see device memory, logcat or the APK; the real behavior of SecureStore on a device is checked in 3.7. Stage 2.9.1 is complete; next is 2.9.2.

## Stage 3 — UI design system
- 3.1 DONE: `packages/ui` (`@sis/ui`), pure TypeScript with no React or React Native, so mobile, web and Windows share it. `colors.ts` is the ONLY place a color value is written: semantic tokens (`background`, `surface`, `text`, `primary`, `success`, `onSolid`...) for the four modes `day`, `night`, `black`, `white` (default `white`, `DEFAULT_THEME_MODE`); `getColors(mode)` returns a frozen palette and falls back to White for an unknown value. Look taken from the approved PharmaOS reference: navy text, deep teal action, royal-blue accent, rust and amber for warnings. `spacing.ts`: one 4-point scale `space` and named measures `layout` (screen and card padding, gaps, 48 touch target). Spacing is direction-free: screens use start/end, never left/right (3.2). `contrast.ts` has the WCAG math. Tests (`packages/ui/test`, Node): all modes have identical tokens, only valid hex, frozen, text >= 4.5:1 on every canvas and card, text on solid and soft colors >= 4.5:1, borders, accents and chart colors >= 3:1; a scan fails if `apps/mobile` contains a color literal. `apps/mobile/App.tsx` now reads its colors and spacing from `@sis/ui`.
- Not in 3.1 (by design): switching and remembering the mode (3.3), font and RTL (3.2), radius and shadow (3.4). Not checked: how the colors look on a real screen (3.5 and 3.6), and the scan for color literals is textual, not a proof.

- 3.2 owner decision (license policy): `policy.allowedLicenses` in `docs/security/dependency-review.json` now also contains the exact expression `MIT AND OFL-1.1`, which is what `@expo-google-fonts/cairo` declares (MIT for the package code, SIL Open Font License 1.1 for the font files). Nothing broader was allowed: the check still compares the manifest with the license the installed package declares, and any other new expression fails until the owner decides again. OFL 1.1 lets the app embed and redistribute the font; the font must not be sold on its own. The two new rows in `docs/security/DEPENDENCIES.md` were added by hand; its audit section was not re-run (task 12.4).

- 3.2 DONE: Arabic font and right-to-left. Font: Cairo (one of the two the spec allows), from the npm package `@expo-google-fonts/cairo` (package license MIT, font files SIL Open Font License 1.1: free to embed and redistribute with the app) loaded by `expo-font`. `packages/ui/src/typography.ts` (pure data): four family names (`Cairo_400Regular`, `_500Medium`, `_600SemiBold`, `_700Bold`), the size scale `fontSize` (12 to 32) and ready styles `textStyles` (display, heading, title, bodyLarge, body, bodySmall, label, caption) with line height at least 1.4 times the size. Weight is chosen by family, never by `fontWeight` (Android ignores it for custom fonts); no `letterSpacing` (it breaks Arabic joining). `packages/ui/src/rtl.ts`: `DEFAULT_LANGUAGE` ar, `isRtlLanguage`, `writingDirectionFor`. `apps/mobile/src/fonts.ts` (the only importer of expo-font) loads the four files under the token names; `apps/mobile/src/rtl.ts` (the only user of I18nManager) calls allowRTL/forceRTL and reports `restartNeeded`. The verify screen shows a line if the font failed to load or a restart is needed. Tests (Node): scale order, line heights, family names, no extra style keys, language codes, a scan that fails on hand-written fontSize/fontFamily/fontWeight/letterSpacing/writingDirection and on physical left/right in `apps/mobile`, and a check that the four family names exist in the installed font package.
- Not done in 3.2: Android keeps a forced direction for the NEXT start, so the first launch on a phone whose system language is not Arabic can still be left to right (the screen says so); how Cairo and RTL actually look and behave on a device is checked in 3.5 to 3.7. Which digits to show (Western or Arabic-Indic) is not decided here. `docs/security/DEPENDENCIES.md` is not regenerated (it records audit results; task 12.4 regenerates it); the review manifest `dependency-review.json` IS updated and checked.

- 3.3 DONE: the four appearance modes can be chosen and are remembered. Decisions are in `packages/ui/src/theme-preference.ts` (pure, tested in Node): `THEME_STORAGE_KEY` (`sis.theme.mode`), `parseThemeMode` (exactly `day`, `night`, `black` or `white`; no trimming, no case change), `loadThemeMode` (nothing stored, a damaged value or an unreadable store all give the default White, never an exception; a damaged value is not erased until the person chooses), `saveThemeMode` (writes, reads back, returns false on any failure, never throws), `createThemeSaver` (saves run in the order of the taps, so a slow earlier write cannot overwrite a later choice; a failed save does not block the next), `nextThemeMode`, `isDarkMode`, `statusBarStyleFor` (checked against the real canvas luminance of each palette) and `THEME_MODE_LABELS` (Arabic and English names). App: `apps/mobile/src/theme.tsx` is the ONLY file that calls `getColors`; `ThemeProvider` loads the remembered mode before showing the screens, gives `useTheme()` (`mode`, `colors`, `saveFailed`, `setMode`) and `useThemedStyles(make)` (styles rebuilt only when the mode changes), and sets the status bar icons for the mode. `apps/mobile/src/ThemeSwitcher.tsx`: four options, each with a swatch of its own canvas, the chosen one marked by a thicker border and a check mark (not by color alone), radio roles for accessibility, 48 touch target, and a visible warning if the choice could not be saved. `App.tsx` no longer fixes a palette at load time. The choice is a preference, not a secret: it uses the raw `deviceStore` (not the vault) and is per device, not per user. Tests: `packages/ui/test/theme-preference.test.ts` (16) and `theme-usage.test.ts` (a scan: only `theme.tsx` calls `getColors`, no screen keeps a module-level `colors`, the app is wrapped in `ThemeProvider`).
- Not done in 3.3 (by design): radius, shadow, buttons and cards (3.4); following the phone's own light or dark setting (not asked; the default stays White); a per-user mode (needs the signed-in user, after 3.5). Known limit: before the stored mode is read, a blank White canvas can show for a moment, so a Night or Black user may see a short light flash at start (removing it needs the native splash screen, to be decided in 3.6). Not run on a real device until the APK is built (3.6, 3.7); the screen and the check mark are not judged on a real screen yet.
