# Tauri JavaScript library (task 3.18.4.1)

Generated 2026-12-13 by `node scripts/verify-tauri-api-lib.mjs --write-doc 2026-12-13`. Same rules as `docs/security/ARGON2ID-WEB-LIBRARY.md`.

## Decision
`@tauri-apps/api` 2.13.0 (Apache-2.0 OR MIT), the official JavaScript side of Tauri 2. Range in use: `^2.13.0` (runtime in `apps/mobile`). It is imported by ONE file, `apps/mobile/src/windows-invoke.ts`, and only for its `invoke` function (`@tauri-apps/api/core`).

## Verified by the script (installed package)
- PASS: name is @tauri-apps/api (@tauri-apps/api)
- PASS: license is declared and every alternative of it is allowed by the policy (Apache-2.0 OR MIT)
- PASS: no runtime dependencies ({})
- PASS: no install-time scripts (preinstall/install/postinstall)
- PASS: @tauri-apps/api/core resolves from apps/mobile (/node_modules/.pnpm/@tauri-apps+api@2.13.0/node_modules/@tauri-apps/api/core.cjs)
- PASS: ships TypeScript types that declare invoke (/apps/mobile/node_modules/@tauri-apps/api/core.d.ts)
- PASS: same major version as the Rust `tauri` crate in apps/windows/Cargo.lock (npm 2.13.0, crate 2.13.1)
- PASS: integrity of this version is recorded in pnpm-lock.yaml
- PASS: installed version is at least 14 days old (15 days)
- Published: 2026-11-28
- Rust crate `tauri` in apps/windows/Cargo.lock: 2.13.1 (same minor version)
- Integrity recorded in pnpm-lock.yaml: `sha512-O0uLpOZcFxbHMtkSv8sE6WNTuoUu4pOHtKQn0R6GPAFNJaOgaFa+LrR3emw1jRWA9ebVC8PZUS3Q2p881yFNrA==`

## Why this one
- It is the library the Tauri project itself publishes for the page, versioned together with the Rust `tauri` crate that apps/windows already uses.
- Apache-2.0 OR MIT; both alternatives are in the license policy (the policy lists the combined text, see `docs/security/dependency-review.json`). No runtime dependencies, no install scripts, ships its own types.
- The page needs it only to call our five commands (`db_open`, `db_exec`, `db_query`, `db_run`, `db_close`). The commands, not this library, decide what is allowed: no command takes a key or a path (task 3.18.2).

## Rejected options
- Calling Tauri's private internals on `window` directly: undocumented, can change in any release, no types.
- The global `window.__TAURI__` object (`withGlobalTauri`): makes every Tauri API reachable by any script of the page and is off in this app on purpose.
- A ready-made SQL plugin for Tauri: the page would choose the connection and the SQL text, which is the opposite of the design (key and file stay in Rust, statements pass the guard of `sis-windows-db`).

## Not verified (said plainly)
- That it works inside a real Tauri window: nothing was started on Windows (3.18.5).
- That the strict Content-Security-Policy of `apps/windows/app/tauri.conf.json` lets the calls through (`connect-src` names `ipc:` and `http://ipc.localhost`, as the Tauri 2 documentation says; not tested).
- That an app command needs no extra permission entry for the page: Tauri 2 allows the app's own commands by default unless an app manifest restricts them; not tested.
- Minor versions of the npm package and the Rust crate: Tauri advises keeping them equal; the check above only requires the same major version.
- That the library has no vulnerability: this review does not replace `pnpm audit` (`docs/security/DEPENDENCIES.md`, repeated before release, task 12.4).
