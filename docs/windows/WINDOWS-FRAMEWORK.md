# Windows framework decision (task 3.17)

STATUS: CONFIRMED BY ONE RUN on a GitHub Windows runner (workflow `Windows cipher check` #1, commit 1e5e64c, both jobs green). NOT yet tested on a
real Windows 10 or 11 PC: that is for 3.18. The first lines of sections 1 to 5 were written before the run and are kept as they were.
Nothing in this document was checked online: the session that wrote it had no network, so facts about the options come from the
author's knowledge and are marked "to verify" where a version or a license matters.

## 1. The question
SPEC: "Windows: Tauri 2 (only after SQLCipher compatibility is tested)". So 3.17 must (a) choose the Windows framework and
(b) test that the local database is really encrypted with it, on Windows, before 3.18 builds the first Windows app.

## 2. Options compared
| Option | Local encrypted database | Reuses our TypeScript code | Weight and attack surface | Verdict |
|---|---|---|---|---|
| Tauri 2 (Rust core + system WebView2) | rusqlite with SQLCipher compiled in (`bundled-sqlcipher-vendored-openssl`). Tested by this task. | The UI is the Expo web export shown in the WebView; `@sis/core`, `@sis/db`, `@sis/ui` run unchanged in it. | Small installer; WebView2 comes with Windows 10/11 (to verify for the oldest supported Windows 10). Rust is a new language for the project. | CANDIDATE (SPEC default) |
| Electron | Needs a native SQLCipher module for Node; building native modules on Windows is the known pain (to verify). | Same web export. | Large (ships its own Chromium and Node); bigger attack surface to keep patched. | FALLBACK if Tauri fails the test |
| react-native-windows | Would need its own SQLCipher binding; Expo does not support it as a target (to verify). | Same React Native code, but a second native renderer to keep alive. | Heavy build tooling (Visual Studio, UWP/WinUI). | Rejected: two UI stacks to maintain |
| Browser/PWA on Windows | The web build: plain SQLite WASM, NOT encrypted (3.16.5). | Fully. | None. | Rejected for "Windows app": it cannot meet SPEC rule 10 for encryption |

## 3. Decision
Tauri 2 is the candidate. Reasons: it is the SPEC's default, SQLCipher can be compiled into its Rust core (so no system library or
separate install on the customer's PC), it reuses the web export, and it is small. Electron is the named fallback and is NOT started
unless the Windows run of this task fails for a reason we cannot fix.

## 4. What the spike tests (apps/windows-spike, run by .github/workflows/windows-cipher.yml on `windows-latest`)
Job `encryption` (`cargo test`, 7 tests):
1. SQLCipher is really in the binary: `PRAGMA cipher_version` answers (without SQLCipher, `PRAGMA key` is silently ignored and data would be plain).
2. Data written is read back after closing and reopening with the same key.
3. The closed database file, its `-wal` and `-journal` files do not contain readable text: a marker, `CREATE TABLE`, a table name, `SQLite format 3`.
4. Control: the same scan DOES find those texts in a plain SQLite file (a scan that never finds anything proves nothing).
5. A wrong key is refused (`wrong_key`); opening without a key cannot read the file.
6. Malformed keys are refused before any file is created (same rule as `packages/db/src/encryption.ts`: 64 lowercase hex characters).
7. A path with Arabic letters and spaces works (Windows folders and user names are often not ASCII).
Job `tauri-shell`: an empty Tauri 2 program that links the same SQLCipher code builds on Windows; the program is built, NOT started
(a runner has no screen); every Rust package and its declared license is listed, and the job fails on a missing or unlisted license.
The test key comes from the system random source in the test; no key is written in the code or printed.

## 5. What this does NOT prove (said plainly)
- It does not prove the app on a real customer PC: a runner is Windows Server with a different WebView2 setup. A real Windows 10 and 11 machine is for 3.18.
- The encryption check is the file scan plus the cipher version, the same strength as the Android check (3.7): it does not see memory, logs or backups.
- Not decided here and needed by 3.18: (a) where the key lives on Windows (Windows Credential Manager or DPAPI, the equivalent of 2.9.1; the
  spike never stores a key), (b) the Argon2id engine for Windows (the web `hash-wasm` engine runs in the WebView, or a Rust crate), (c) the
  bridge: the encrypted database lives in Rust, so the web code needs a `SqlDriver` that calls Tauri commands. The SQLite WASM driver of 3.16.5
  must NOT be used on Windows (it is not encrypted), (d) signing the installer (12.6), (e) the WebView2 runtime on old Windows 10.
- `Cargo.lock` is still NOT committed. The run uploaded it as the artifact `windows-spike-cargo-lock`; the first step of 3.18 is to download it and commit it as `apps/windows-spike/Cargo.lock`, so builds are repeatable.
- Crate versions were not checked online when written. The run resolved them without a problem (see section 6).

## 6. Results (workflow run #1, commit 1e5e64c, manually started)
| Item | Result | Evidence |
|---|---|---|
| Job `encryption` on windows-latest | PASSED, 7 of 7 tests, 11m 6s | run #1 summary: "Encryption tests on Windows: PASSED (7 tests)"; system Microsoft Windows Server 2025 Datacenter 10.0.26100; rustc 1.100.1 |
| SQLCipher version printed | NOT SEEN | the line is in the log of the step `Encryption tests`; it was not sent. Test 1 fails if `cipher_version` is empty, so a pass means SQLCipher answered |
| Job `tauri-shell` on windows-latest | PASSED, 15m 51s | `sis-tauri-shell.exe` built (debug, 18511872 bytes) with tauri 2.13.1 and the SQLCipher code linked in. NOT started: a runner has no screen |
| Licenses table | PASSED | 390 Rust packages, none without a license, none outside the allowed list. `libsqlite3-sys` 0.30.1 and `openssl-src` 300.1+3.6.3 are in the list |
| Final decision | Tauri 2 for 3.18. Electron fallback NOT needed | |

Notes from the table, for the owner: several packages are MPL-2.0 (`cssparser`, `selectors`, `dtoa-short`, `option-ext` and others), a file-level
copyleft license: allowed by our list, but worth one line in the license review of 12.4. `r-efi` offers LGPL only as one option next to MIT and Apache-2.0.
Two warnings in the run say Node.js 20 is deprecated for some GitHub actions: not an error, to look at in 12.x.
Not evidence: nothing here shows the window opens, WebView2 works, or that the file is encrypted on a customer PC.
