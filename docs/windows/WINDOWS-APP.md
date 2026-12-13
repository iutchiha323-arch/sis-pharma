# Windows app (task 3.18)

STATUS: 3.18.1 and 3.18.2 are code complete. NOT built on Windows yet. NOT run on a real PC.
Why split: the Windows app needs a Rust database layer, a Windows key store and a bridge to the web code. Each is one task in its own conversation.

| Part | What | State |
|---|---|---|
| 3.18.1 | Tauri 2 window that shows the web export; the workflow that builds the .exe; the platform "windows" that provides nothing yet; the browser database refuses to open inside it | code complete, not built on Windows |
| 3.18.2 | Rust commands: open, exec, query, run, close on the SQLCipher database (reusing `cipher-check`) with tests | code complete; Rust tests written, run by the owner in Codespaces; not built on Windows |
| 3.18.3 | Key storage in Windows Credential Manager (Rust crate to review for license), a key never leaves Rust | not started |
| 3.18.4 | TypeScript `SqlDriver` and secret vault that call the Rust commands; Argon2id engine decision; sign-in on Windows | not started |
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
- The page cannot call the commands yet (no bridge: 3.18.4) and `db_open` cannot succeed until 3.18.3. Nothing in the app opens a database on Windows yet.
- The key string is not wiped from memory after the open (no `zeroize` crate in the project). Whether to add one is a decision for 3.18.3.
- The guard is text-based on purpose. It has no SQL parser; it refuses too much rather than too little.
- `apps/windows/Cargo.lock` does not exist yet: download the artifact `windows-app-cargo-lock` after the first green run and commit it.
