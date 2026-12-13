# Windows app (task 3.18)

STATUS: 3.18.1 is code complete. NOT built on Windows yet. NOT run on a real PC.
Why split: the Windows app needs a Rust database layer, a Windows key store and a bridge to the web code. Each is one task in its own conversation.

| Part | What | State |
|---|---|---|
| 3.18.1 | Tauri 2 window that shows the web export; the workflow that builds the .exe; the platform "windows" that provides nothing yet; the browser database refuses to open inside it | code complete, not built on Windows |
| 3.18.2 | Rust commands: open, exec, query, run, close on the SQLCipher database (reusing `cipher-check`) with tests | not started |
| 3.18.3 | Key storage in Windows Credential Manager (Rust crate to review for license), a key never leaves Rust | not started |
| 3.18.4 | TypeScript `SqlDriver` and secret vault that call the Rust commands; Argon2id engine decision; sign-in on Windows | not started |
| 3.18.5 | Real PC check list result, WebView2 on old Windows 10, update of the limits notice | not started |

## What 3.18.1 contains
- `apps/windows` (own Cargo workspace) with the crate `sis-windows-app`: one window, no command the page can call. At start it writes the SQLCipher version linked into the program in the window title (the line that run #1 of 3.17 never reported).
- `.github/workflows/windows-app.yml` (manual): job 1 builds `apps/mobile/dist` on Linux, job 2 builds the program on a Windows runner with that export inside (`--features custom-protocol`, release) and uploads `sis-pharma-windows-preview` (the .exe) and `windows-app-cargo-lock`.
- `@sis/ui`: the platform `windows` (`windowsShellOf` sees the marker Tauri puts on the page). It provides nothing, so the limits notice shows its own lines.
- `database.web.ts` throws `windows_database_not_ready` inside the Windows app, so the plain browser database is never used there (SPEC rule 10). The first screen is therefore the "could not open" card with the limits notice. That is the expected result of this part.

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
- `apps/windows/Cargo.lock` does not exist yet: download the artifact `windows-app-cargo-lock` after the first green run and commit it.
