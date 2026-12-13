# Windows framework decision (task 3.17)

STATUS: CANDIDATE CHOSEN, NOT CONFIRMED. The choice below becomes final only when the workflow `Windows cipher check` is green on a
Windows runner (both jobs) and the owner has pasted its result in section 6. Until then nothing here may be called "tested on Windows".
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
- `Cargo.lock` is not committed yet (it could not be generated without network). The workflow uploads it as an artifact; commit it before 3.18 so builds are repeatable.
- Crate versions use "rusqlite 0.32" and "tauri 2" and were NOT checked online. If cargo cannot resolve them the run fails and the version is the fix, not a reason to drop the framework.

## 6. Results (to be filled after the run)
| Item | Result | Evidence |
|---|---|---|
| Job `encryption` on windows-latest | NOT RUN | link to the run |
| SQLCipher version printed | NOT RUN | line from the test log |
| Job `tauri-shell` on windows-latest | NOT RUN | link to the run |
| Licenses table | NOT RUN | job summary |
| Final decision | Tauri 2 candidate (unconfirmed) | |

If a job fails: write the failing step here and fix it as a new task. Do not change a line from NOT RUN to a pass without the run link.
