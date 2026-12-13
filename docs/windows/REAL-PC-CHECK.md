# Real PC check of the Windows app (task 3.18.5)

STATUS: the check list, the collector and the verifier are written. NO real PC has been checked yet: `REAL-PC-RESULT.json` says `not_run`, and the
limits notice keeps the wording "not checked on a real Windows PC". Only a PASSED run recorded by `scripts/verify-windows-pc-report.mjs --record` changes that wording.

## What runs where
| Part | Where | What it does |
|---|---|---|
| `scripts/windows-pc-check.ps1` | the real PC | reads the system, the WebView2 version, the program file, the database file and the NAMES of the Credential Manager entries; writes one JSON report. Starts nothing, asks nothing, uses no network, reads no secret value, changes nothing. |
| `scripts/verify-windows-pc-report.mjs` | Codespaces | reads the report(s) and what the owner saw, prints PASS / FAIL / NOTE per check and PASSED or NOT PASSED. With `--record` writes `REAL-PC-RESULT.json` and, only on PASSED, turns `WINDOWS_REAL_PC_CHECKED` on. |
| `docs/windows/REAL-PC-RESULT.json` | the repository | the record. Failed runs are kept too. |

## The PC must be
A real Windows 10 or 11 PC (product type 1). A Windows Server machine or a CI runner can never give PASSED. Use a PC without real pharmacy data: this is a preview.

## Steps (about 20 minutes)
1. In GitHub: Actions -> "Windows app" -> Run workflow. When it is green, download the artifact `sis-pharma-windows-preview` (the .exe). Copy `scripts/windows-pc-check.ps1` to the PC too (it is a text file).
2. On the PC, PowerShell, BEFORE starting the app:
   `powershell -NoProfile -ExecutionPolicy Bypass -File .\windows-pc-check.ps1 -Exe "C:\path\sis-windows-app.exe" -Stage before`
   It writes `sis-pc-report-before.json`. Expected: no database file, no database key.
3. Start the .exe by double click. Write down, as you see it:
   - SmartScreen: a blue warning "Windows protected your PC" appears or not (the program is unsigned, so a warning is normal). Choose "More info" -> "Run anyway".
   - The window opens. Copy the window title exactly (it holds the SQLCipher version).
   - Owner setup: make the first owner account. With a stopwatch (a phone), measure the seconds from pressing the button until the next screen. This is the password check time; write it in milliseconds (2.5 seconds = 2500).
4. Close the app (the X). Start it again. Expected: you are still signed in, or you sign in again with the same password and no error.
5. On the PC again, with the app CLOSED:
   `powershell -NoProfile -ExecutionPolicy Bypass -File .\windows-pc-check.ps1 -Exe "C:\path\sis-windows-app.exe" -Stage after`
   It writes `sis-pc-report-after.json`.
6. Copy the two JSON files to Codespaces (drag them into the file tree, into a folder that is NOT committed, for example `/tmp`), then:
   `node scripts/verify-windows-pc-report.mjs --before /tmp/sis-pc-report-before.json --after /tmp/sis-pc-report-after.json --window-opened yes --title "THE TITLE YOU COPIED" --signin ok --reopen ok --argon-ms 2500 --smartscreen warning --machine "Office PC Win11"`
   Read the PASS / FAIL lines. Add `--record` only when you want the result written.
7. If a check FAILS, do not change the notice. Report the FAIL lines (they hold no secret) in a new conversation.

## What each gate proves, and what it does not
- Gates: real PC; WebView2 found; same program in both reports; `sis-pharma.db` exists and has no plain SQLite header and no readable SQL text (also its -wal and -journal files); the database key, the session token and the audit key are Credential Manager entries; the window opened; the title names the SQLCipher version; owner setup or sign-in worked (so the WebAssembly Argon2id engine ran under the window's policy); the second start worked; a password-check time was recorded.
- Not proved: that the data is safe from another program of the same Windows user or an administrator (Credential Manager does not promise that, and the notice says so); that no readable copy of data stays in memory, logs or temporary files (the scan looks at the database files only); the unsigned program (NotSigned is recorded, signing is task 12.6); a key backup (stage 9).
- Notes, not gates: "fresh start" (no database before the first run), the password check time over 3000 ms (then a Web Worker or a Rust command is decided later with that number), the signature state.

## Old Windows 10
"Old" here means a Windows 10 build older than 19041 (version 2004). Run the same steps on such a PC if one exists. The verifier prints whether the PC counts as old, and `coverage.oldWindows10` becomes true only when a PASSED run was on an old build. If no such PC is tested, that stays `false` and the notes must keep saying the old-Windows-10 case is not covered. WebView2 is the part to watch: if the report says `NOT FOUND`, the program does not start properly, and the answer is a decision for a later task (a bootstrapper in the installer, 12.6), not a fix here.

## What changes in the notice
- Before a PASSED run: nothing. The database line says it was not checked on a real Windows PC.
- After a PASSED run is recorded: only the database line changes, to say it WAS checked on a real PC (with the sentence that this is one PC and not a promise for every PC). The other four lines stay: it is still a preview, Credential Manager has its limits, the key has no backup, the session stays after closing.
- The notice itself is not removed: those four lines stay true until the later stages change them.
