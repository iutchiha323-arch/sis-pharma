# Argon2id engine of the Windows app (task 3.18.4.3)

Generated 2026-12-13 by `node scripts/verify-argon2-windows.mjs --write-doc 2026-12-13`. Library review of the web engine: `docs/security/ARGON2ID-WEB-LIBRARY.md` (3.16.4); of the Android engine: `docs/security/ARGON2ID-LIBRARY.md`.

## Decision
The Windows app uses `hash-wasm` 4.13.0 (MIT), the SAME WebAssembly engine as the web, running inside the WebView. No Rust Argon2id crate, no new Tauri command, no new dependency, no new license.
`apps/mobile/src/argon2.web.ts` is the file Metro picks for the web export, and the Windows window shows that export, so the engine is already the one in use. This task adds the proof and the rule (`passwordEngineOf` in `@sis/ui`), not a second engine.

## Verified by the script (installed package and policy text)
- PASS: name is hash-wasm (hash-wasm)
- PASS: license is MIT (MIT)
- PASS: no runtime dependencies ({})
- PASS: no install-time scripts (preinstall/install/postinstall)
- PASS: same version as the one reviewed for the web (3.16.4) (4.13.0)
- PASS: hash-wasm is a runtime dependency of apps/mobile (the app the Windows window shows) (^4.13.0)
- PASS: index.esm.js: no eval, no Function constructor, no worker, no network call (none found)
- PASS: index.esm.js: builds WebAssembly from bytes it carries itself
- PASS: index.umd.js: no eval, no Function constructor, no worker, no network call (none found)
- PASS: index.umd.js: builds WebAssembly from bytes it carries itself
- PASS: CSP script-src allows 'self' and 'wasm-unsafe-eval' only ('self' 'wasm-unsafe-eval')
- PASS: CSP never allows 'unsafe-eval' or script from another site
- PASS: CSP lets the page talk only to itself and to Tauri (the engine makes no request) ('self' ipc: http://ipc.localhost)
- PASS: no Rust file of the Windows app mentions Argon2, password-hash or a password (none)
- PASS: the child process really cannot call eval or new Function
- PASS: under that rule the library still gives the Argon2 reference vector (v1.3, t=2, m=64 MiB, p=1)
- PASS: under that rule the default parameters (19456 KiB, t=2, p=1) run (76 ms in Node (WebView2 is slower))

## Why not a Rust crate
- The password is typed in the page and is a JavaScript string there. Hashing it in Rust would only move it through one more call; it would not keep it out of the page, so it gives no security gain.
- A Rust crate (for example the RustCrypto `argon2` crate, MIT OR Apache-2.0) would add a new dependency to review, a sixth command, error codes, a TypeScript wrapper and tests in code that could not be compiled in the session that wrote this task. That is more surface for no gain in safety.
- Both engines produce the same Argon2id v1.3 value and the same `$argon2id$v=19$...` text (`packages/core/src/password.ts`), so a hash made on Android, the web or Windows is checked the same way on any of them. A later move to Rust would not break stored hashes.
- What Rust would give is speed and no freeze of the window (a command can run off the main thread). That is a measurable problem, not a known one: it is decided after the real PC check (3.18.5), with a number.

## What changed in the code
- `packages/ui/src/web-platform.ts`: `passwordEngineOf(platform)` states which kind of engine each platform uses: `native_module` (Android), `webassembly` (web and Windows), `none` (unknown system). The capability `nativePasswordHashing` stays false for Windows: WebAssembly is not native.
- Tests: `packages/ui/test/password-engine.test.ts`, `scripts/test/windows-argon2.test.mjs` (policy text, no Rust Argon2, and the real library run under the no-eval rule).

## Not verified (said plainly)
- Nothing ran inside WebView2 or on a real PC. The no-eval run is Node with `--disallow-code-generation-from-strings`: it matches what the CSP forbids for `eval` and `new Function`, but it is not the Windows window. Whether WebView2 accepts the embedded module under this CSP is a check of 3.18.5 (sign in, or the owner setup, must finish).
- Speed: measured in Node only. The engine runs on the main thread, so the window may freeze for a moment while a password is checked; a Web Worker or a Rust command are later options, decided after the number from a real PC.
- The memory of the page is not wiped: the password string stays in JavaScript until it is collected (same as the web and Android).
- That the library has no vulnerability: this review does not replace `pnpm audit` (`docs/security/DEPENDENCIES.md`, repeated before release, task 12.4).
- Wiring sign-in on Windows (`openAppStorage`, the vault, the screens) is task 3.18.4.4, not this one.
