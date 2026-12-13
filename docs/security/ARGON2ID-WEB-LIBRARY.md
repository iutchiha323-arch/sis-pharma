# Argon2id library for the web (task 3.16.4)

Generated 2026-12-13 by `node scripts/verify-argon2-web-lib.mjs --write-doc 2026-12-13`. Same rules as `docs/security/ARGON2ID-LIBRARY.md` (Android).

## Decision
`hash-wasm` 4.13.0 (MIT), Argon2id compiled to WebAssembly. Range in use: `^4.13.0` (runtime in `apps/mobile`, dev in `packages/core` for its test).

## Verified by the script (installed package)
- PASS: name is hash-wasm (hash-wasm)
- PASS: license is MIT (MIT)
- PASS: no runtime dependencies ({})
- PASS: no install-time scripts (preinstall/install/postinstall)
- PASS: ships TypeScript types (dist/lib/index.d.ts)
- PASS: exports argon2id
- PASS: reference vector (Argon2id v1.3, t=2, m=64 MiB, p=1) matches
- PASS: default parameters (19456 KiB, t=2, p=1) run (81 ms in Node (the browser is slower))
- PASS: installed version is at least 14 days old (35 days)
- Published: 2026-11-07
- Integrity recorded in pnpm-lock.yaml: `sha512-GrWl7wsV46fKIXQZB5ebskLZLAmKL6d9RS0fspCxDeQyjoNu1AfTJTMLPOJyfzaQm0ldFiwFN21/w+sE/kgEFQ==`

## Why this one
- Real WebAssembly Argon2id, so a login is not seconds of JavaScript. The Android decision rejected pure JavaScript for Hermes; a browser with WebAssembly is a different case.
- MIT, no runtime dependencies, no install scripts, ships its own types.
- The WebAssembly module is embedded in the JavaScript, so no `.wasm` file has to be served and no network request is made at hashing time.
- Used only by `apps/mobile/src/argon2.web.ts` (Metro picks it on the web). The Android bundle does not contain it: `argon2.ts` is unchanged.

## Rejected options
- `argon2-browser`: no recent releases; needs its `.wasm` file served and a bundler workaround.
- `@noble/hashes` (pure JavaScript Argon2id): good library, but too slow for a login screen at the OWASP minimum parameters.
- `react-native-quick-crypto`: native only, and the Android review already rejected it (OpenSSL clash with SQLCipher).

## Not verified (said plainly)
- That the web app runs in a real browser: nothing is opened in one (3.16.6 has the browser check list).
- Speed in the target browsers: measured here in Node only. The web engine runs on the main thread, so the page can freeze for a moment while a password is checked. A Web Worker is a possible later improvement, not done here.
- That the library has no vulnerability: this review does not replace `pnpm audit` (`docs/security/DEPENDENCIES.md`, repeated before release, task 12.4).
- A strict Content-Security-Policy would need `'wasm-unsafe-eval'` for WebAssembly. No policy exists yet; decide it when the web is served (3.16.6 / 12.7).
- The Android engine on a device (still open from 2.6.3 / 3.6).
