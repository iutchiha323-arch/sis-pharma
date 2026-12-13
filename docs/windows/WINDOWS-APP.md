# Windows app (task 3.18)

STATUS: 3.18.1, 3.18.2 and 3.18.3 are code complete. NOT built on Windows yet. NOT run on a real PC. Task 3.18.4.1 (the TypeScript bridge; no screen uses it yet) is code complete too.
Why split: the Windows app needs a Rust database layer, a Windows key store and a bridge to the web code. Each is one task in its own conversation.

| Part | What | State |
|---|---|---|
| 3.18.1 | Tauri 2 window that shows the web export; the workflow that builds the .exe; the platform "windows" that provides nothing yet; the browser database refuses to open inside it | code complete, not built on Windows |
| 3.18.2 | Rust commands: open, exec, query, run, close on the SQLCipher database (reusing `cipher-check`) with tests | code complete; Rust tests written, run by the owner in Codespaces; not built on Windows |
| 3.18.3 | Key storage in Windows Credential Manager (Rust crate to review for license), a key never leaves Rust | code complete; Rust tests written, run by the owner in Codespaces (in-memory store) and on the Windows runner (real Credential Manager); not built on Windows |
| 3.18.4 | TypeScript `SqlDriver` and secret vault that call the Rust commands; Argon2id engine decision; sign-in on Windows | split in four (3.18.4.1 to 3.18.4.4): 3.18.4.1 code complete, the rest not started |
| 3.18.5 | Real PC check list result, WebView2 on old Windows 10, update of the limits notice | not started |

## What 3.18.1 contains
- `apps/windows` (own Cargo workspace) with the crate `sis-windows-app`: one window, no command the page can call. At start it writes the SQLCipher version linked into the program in the window title (the line that run #1 of 3.17 never reported).
- `.github/workflows/windows-app.yml` (manual): job 1 builds `apps/mobile/dist` on Linux, job 2 builds the program on a Windows runner with that export inside (`--features custom-protocol`, release) and uploads `sis-pharma-windows-preview` (the .exe) and `windows-app-cargo-lock`.
- `@sis/ui`: the platform `windows` (`windowsShellOf` sees the marker Tauri puts on the page). It provides nothing, so the limits notice shows its own lines.
- `database.web.ts` throws `windows_database_not_ready` inside the Windows app, so the plain browser database is never used there (SPEC rule 10). The first screen is therefore the "could not open" card with the limits notice. That is the expected result of this part.

## What 3.18.2 contains
- Crate `apps/windows/db` (`sis-windows-db`, no Tauri code): `Database` holds ONE SQLCipher connection behind a lock and offers `open`, `exec`, `query`, `run`, `close`. It opens only through `sis_cipher_check::open_encrypted` (task 3.17), so the key check, "SQLCipher is really in this program" and "this key opens this file" are the same code that passed on the Windows runner.
- `apps/windows/app/src/commands.rs`: five Tauri commands (`db_open`, `db_exec`, `db_query`, `db_run`, `db_close`) that only call that crate. `main.rs` manages the `Database` and closes it at exit.
- The page gives no key and no path. The key comes from a `KeySource`; in 3.18.2 it is `KeyStoreNotReady`, so `db_open` answers `key_store_not_ready` and creates no file. 3.18.3 replaces it with Windows Credential Manager. The file is always `sis-pharma.db` in the app data folder that Rust chooses (`app_data_dir`).
- Guard (`guard.rs`): the page may not send `PRAGMA key/rekey/hexkey/kdf_iter/cipher_*` (except reading `cipher_version`), `ATTACH`, `VACUUM ... INTO`, `sqlcipher_export`, `load_extension`, or text with a NUL. It reads words, so quoted text, comments and a column called `key` are fine; a quoted pragma name (`PRAGMA 'key'`) is still caught. It is a second line of defence: the first is that the page is our own bundle under a strict CSP and never holds the key.
- Values: parameters are null, string or a finite number (no boolean, array, object). Results are refused, not changed, when they cannot reach JavaScript exactly: a blob, an integer beyond 2^53 - 1, two columns with one name.
- Errors: fixed codes (`not_open`, `already_open`, `key_store_not_ready`, `key_invalid`, `cipher_unavailable`, `wrong_key`, `open_failed`, `forbidden_statement`, `invalid_parameter`, `unsupported_value`, `duplicate_column`, `busy`, `sql`, `internal`). Only `sql` carries text: SQLite's own message (cut to 300 characters), which is what `toStorageError` in `@sis/db` reads (`UNIQUE constraint`, rule names such as `append_only`). It holds no row value, no key and no path. `busy` reads "database is locked".
- Transactions: `BEGIN IMMEDIATE` ... `COMMIT` sent as separate calls run on the same connection, like on Android. Keeping two overlapping transactions apart is the job of the TypeScript storage layer (it already does this on Android).
- Tests: `apps/windows/db/tests/database.rs` (22 tests on a real SQLCipher file: encrypted on disk, reopen, wrong key, no key source, bad keys, double open, closed state, Arabic folder names, forbidden statements, values, injection text kept as data, errors, transactions, 4 threads, PRAGMAs) and `guard.rs` (4 tests). `scripts/test/windows-db.test.mjs` checks the text and wiring and runs in `pnpm test`.
- Workflow `Windows app` now runs `cargo test -p sis-windows-db` on the Windows runner before it builds the program.

## What 3.18.3 contains
- Crate `apps/windows/keystore` (`sis-windows-keystore`, member of the same Cargo workspace): the database key lives in Windows Credential Manager (name `SIS PHARMA`, account `database-key-v1`). The value is the same shape as on Android: 64 lowercase hex characters (256 bits).
- Library decision: crate `keyring` 3 with `default-features = false, features = ["windows-native"]`, declared for Windows only (`[target.'cfg(windows)'.dependencies]`). License `MIT OR Apache-2.0`. The license of it and of everything it pulls in is checked by the step `Licenses of every Rust package` of the workflow (fails on a license outside the list). Random bytes come from the crate `getrandom` 0.3 (the operating system's source), already in `Cargo.lock`. Our crates keep `#![forbid(unsafe_code)]`.
- `CredentialKeySource` is a `KeySource` (the trait of 3.18.2). `Database::open` now asks `key_for(<path of sis-pharma.db>)`; the default of `key_for` is `key()`, so the sources of 3.18.2 are unchanged. The decision table (`key_source.rs`):
  - stored value is a valid key: used.
  - stored value is anything else: `key_invalid`, left as it is (never overwritten).
  - the store cannot be read, or written, or the read-back differs, or the random source fails or gives zeros: `key_store_failed`, nothing created.
  - nothing stored and the database file has bytes (or cannot be checked): `key_missing`. NO new key is made and the file is not touched (SPEC rule 9). A new key could not open the old data and would hide the loss.
  - nothing stored and no database yet (missing or empty file): 32 random bytes are made, stored, read back, then used.
- New error codes: `key_missing`, `key_store_failed` (`sis-windows-db` `DbError`). The page never sees a key; `commands.rs` still has no key, path or secret in any command.
- On any system but Windows `system_key_source()` is `KeyStoreNotReady` (the program is only built on Windows).
- Tests: `apps/windows/keystore/tests/key_source.rs` (18 tests: the rules above, errors never show the stored value, and the key source with a real SQLCipher file: first open makes the key, the file holds neither the data nor the key as text, reopen works, a lost key leaves the file byte for byte the same, another valid key gives `wrong_key`), `windows_store.rs` (Windows only, real Credential Manager: write, read, replace, remove, a second handle, the full database flow, removing the credential), two tests in `apps/windows/db/tests/database.rs`, and `scripts/test/windows-keystore.test.mjs` (text and wiring; runs in `pnpm test`).
- Workflow `Windows app` runs `cargo test -p sis-windows-keystore` on the Windows runner before it builds the program. The tests use their own credential names and remove them at the end.

## What 3.18.4.1 contains
- `packages/db/src/windows-driver.ts` (exported by `@sis/db`): `openWindowsDriver({ invoke })` calls `db_open` and returns a `SqlDriver` (`exec`, `all`, `run`, `close`) plus `cipherVersion`. It is pure: the Tauri `invoke` function is passed in, so Node tests play Rust.
- The page sends only `sql` and `params`. It never sends or applies a key and never sends a path: Rust owns both (3.18.2, 3.18.3). Parameters are checked BEFORE sending (null, text, finite number): Tauri turns NaN and Infinity into null on the way, which would store a NULL without any error. Replies are checked too (rows of null, text and finite numbers; `changes` a whole number from 0): a wrong shape is `bad_reply`, never a guess.
- Calls run one at a time, in the order they were made (a transaction is BEGIN ... COMMIT sent as separate calls). After `close` every call is refused with `not_open` without being sent, and `db_close` is sent once.
- Errors are `WindowsDbError` with a fixed code: the 16 codes of `DbError::code` in Rust, `bridge_failed` (Tauri failed, or the page is not inside Tauri) and `bad_reply`. Only the SQLite text of a `sql` error is kept (cut to 300 characters), so `toStorageError` still sees UNIQUE, rule names and busy. Every other text from Rust or Tauri is dropped, and the original error is not kept as a cause.
- Library: `@tauri-apps/api` 2.13.0, imported by ONE file, `apps/mobile/src/windows-invoke.ts` (only `invoke`). Reviewed by `node scripts/verify-tauri-api-lib.mjs` (installed package: license, no dependencies, no install scripts, types for `invoke`, same major version as the Rust `tauri` crate, age of the release). Result: `docs/security/TAURI-API-LIBRARY.md`. Its license is written as a choice of two; both were already allowed, and the policy file now also lists the combined text.
- Tests: `packages/db/test/windows-driver.test.ts` (20 tests: a fake `invoke` on Node's SQLite that copies Tauri's JSON round trip, including the storage layer: migrations, insert, a transaction that rolls back, close) and `scripts/test/windows-bridge.test.mjs` (text and wiring). The old guard of `scripts/test/windows-app.test.mjs` ("no Tauri npm dependency yet") now allows exactly `@tauri-apps/api`.
- NOT done here: nothing calls the bridge. `database.web.ts` still refuses inside the Windows app (`windows_database_not_ready`); the secret store and the Argon2id engine for Windows are 3.18.4.2 and 3.18.4.3; the wiring and sign-in are 3.18.4.4.

## Not verified in 3.18.4.1 (said plainly)
- Nothing ran inside a Tauri window or on Windows. The fake `invoke` was written from the Rust code, not recorded from the real program.
- The shape Tauri rejects with was ASSUMED: the serialized `CommandError` (`{ code, message }`) for a command error, and a plain text or an Error for Tauri's own failures. Anything else becomes `bridge_failed`.
- That the strict Content-Security-Policy lets the calls through, and that the app's own commands need no extra permission entry in Tauri 2.
- The npm package and the Rust crate may differ in minor version (see `docs/security/TAURI-API-LIBRARY.md`).
- The web export was not rebuilt by this task: the new file is imported by nothing, so the export does not contain it.

## Not verified in 3.18.3 (said plainly)
- No Rust compiler was available in the session that wrote 3.18.3: the Rust code and its tests were written and read carefully but NOT compiled there. The owner's run of `cargo test` in Codespaces (Linux) is the first compile of the `keystore` crate without the Windows part. Report the first compile error if there is one.
- `windows_store.rs` (the `keyring` calls) is compiled only on Windows: first by the workflow. The names used (`Entry::new`, `get_password`, `set_password`, `delete_credential`, `keyring::Error::NoEntry`) are from the `keyring` 3 documentation and were not checked against a compiler. The version that Cargo picks (3.x) was not looked up online when this was written.
- `apps/windows/Cargo.lock` is committed but has no entries yet for `keyring` and what it pulls in. Cargo adds them on the first build (the task script commits the updated file after the Codespaces run); the next green run of the workflow uploads the lock it used as the artifact `windows-app-cargo-lock`.
- Whether the Credential Manager of a GitHub Windows runner accepts a stored credential was not tested. If the tests of `windows_store.rs` fail there, that is the finding, not a reason to hide the test.
- What Credential Manager gives: Windows encrypts the credential for the signed-in Windows user. What it does NOT give: protection from another program running as the same Windows user, or from an administrator. The credential can also be copied away by the user. The `keyring` crate stores it with the persistence "enterprise"; whether that makes it roam with a domain profile was not checked.
- The key is NOT backed up. If the credential is deleted (another Windows user, a Windows reinstall, a cleaned profile) while `sis-pharma.db` stays, the local data cannot be read and `db_open` answers `key_missing`. Moving or recovering the key belongs to stage 9 (backup and restore); it is not designed yet.
- The key string is not wiped from memory: decision of 3.18.3 is not to add `zeroize` now. SQLCipher keeps its own copy of the key for as long as the connection is open, and Rust may copy a `String` while it moves, so wiping one copy would give little and look like more than it is. The key is never printed, logged, put in an error, or sent to the page.
- Nothing was started on a real PC.

## Owner check on a real Windows 10 or 11 PC (after the workflow is green)
1. Actions -> "Windows app" -> Run workflow. When it ends, download the artifact `sis-pharma-windows-preview` and unzip it.
2. Start `sis-windows-app.exe`. The program is not signed, so Windows SmartScreen may warn: "More info" then "Run anyway". Signing is task 12.6.
3. Expected: a window titled `SIS PHARMA (preview) - SQLCipher <version>`; inside it the "could not open the database" card and above it the yellow limits notice (Arabic, right to left).
4. Send me: the exact window title, whether the text and colors look styled, the Windows version, and whether any message about WebView2 appeared.

## Not verified (said plainly)
- Nothing here was compiled or started on Windows: the session that wrote it had no Rust and no network.
- The Content-Security-Policy may block the inline styles that react-native-web adds. If the screen shows unstyled text, that is the cause to look at first.
- The title line `SQLCipher <version>` depends on `set_title` working at start.
- No database exists in the Windows app yet, no key is stored, nobody can sign in. The program is unsigned.
- No Rust compiler was available in the session that wrote 3.18.2: the Rust code and its tests were written and read carefully but NOT compiled there. The owner's run of `cargo test -p sis-windows-db` in Codespaces (Linux) is the first compile; the Windows run is the workflow step. Report the first compile error if there is one.
- The Tauri commands (`commands.rs`, `main.rs`) are not compiled by the Codespaces run (it needs Linux WebKit libraries); they are compiled only by the Windows workflow. `#[tauri::command(async)]`, `AppHandle` and `RunEvent::Exit` are used as in the Tauri 2 documentation but were not checked against a compiler.
- The page cannot call the commands yet (no bridge: 3.18.4). Since 3.18.3 `db_open` can succeed on Windows, but nothing in the app calls it yet.
- The key string is not wiped from memory after the open. Decision of 3.18.3: no `zeroize` crate for now (see "Not verified in 3.18.3").
- The guard is text-based on purpose. It has no SQL parser; it refuses too much rather than too little.
- `apps/windows/Cargo.lock` does not exist yet: download the artifact `windows-app-cargo-lock` after the first green run and commit it.
