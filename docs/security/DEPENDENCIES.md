# Dependency review (task 2.9.2.2)

Generated 2026-12-16 by `node scripts/deps-review.mjs write-doc` from `docs/security/dependency-review.json`, the workspace `package.json` files and `pnpm-lock.yaml`. Do not edit by hand.

## Rule
Every direct dependency must be listed in `docs/security/dependency-review.json` with its exact version range, an allowed license and a reason. `pnpm check:deps` (part of `pnpm test`) fails if a dependency is added, if a range changes without being reviewed, if a dependency is not from the registry as a plain version range, if a license is outside the policy, or if an entry is no longer used. When it fails, edit the manifest in the same commit so the change is seen in review.

Allowed licenses: MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause, ISC, MIT AND OFL-1.1, Apache-2.0 OR MIT. Anything else needs an explicit owner decision and a policy change.

## What the check does not cover
- Transitive dependencies: only `pnpm audit` (below) looks at those.
- Gradle plugins without a version (built into Android and Expo) and Gradle dependencies the build adds by itself.
- Files outside `apps/` and `packages/`; the GitHub Actions in `.github/workflows` (pinned by major version only).
- npm licenses are compared with the license declared by the INSTALLED package. The Gradle license comes from the POM, checked once by `scripts/verify-argon2-lib.py` (docs/security/ARGON2ID-LIBRARY.md).

## Direct dependencies

| Name | Kind | Ranges in use | Resolved | License | Why it is here |
|---|---|---|---|---|---|
| `com.lambdapioneer.argon2kt:argon2kt` | native (apps/mobile/modules/sis-argon2/android) | `1.6.0` | 1.6.0 | MIT | Argon2id password hashing engine, wrapped by apps/mobile/modules/sis-argon2. Decision and checks: docs/security/ARGON2ID-LIBRARY.md (task 2.6.1). |
| `@expo-google-fonts/cairo` | runtime (apps/mobile) | `^0.4.2` | 0.4.2 | MIT AND OFL-1.1 | The Cairo font files (task 3.2). Package license MIT; the fonts are SIL Open Font License 1.1, free to embed and redistribute with the app. |
| `@expo/metro-runtime` | runtime (apps/mobile) | `~58.0.19` | 58.0.19 | MIT | Metro runtime that Expo web builds need in order to start (task 3.16.2). |
| `@tauri-apps/api` | runtime (apps/mobile) | `^2.13.0` | 2.13.0 | Apache-2.0 OR MIT | Tauri 2 JavaScript API: only its invoke function, used by apps/mobile/src/windows-invoke.ts to call the five database commands of the Windows app (task 3.18.4.1). Review: docs/security/TAURI-API-LIBRARY.md. |
| `@types/react` | dev (apps/mobile) | `~19.3.0` | 19.3.3 | MIT | Type definitions for React, used by the mobile app. |
| `expo` | runtime (apps/mobile) | `^58.0.0` | 58.1.1 | MIT | App framework and Android build tooling (stack decision in docs/SPEC.md). |
| `expo-crypto` | runtime (apps/mobile) | `~58.0.9` | 58.0.9 | MIT | Cryptographically secure random bytes for keys and session tokens (docs/security/SECRETS-INVENTORY.md, section 5). |
| `expo-file-system` | runtime (apps/mobile) | `~58.0.16` | 58.0.16 | MIT | Locates and reads the local database file (apps/mobile/src/database.ts), including the check that the file is encrypted. |
| `expo-font` | runtime (apps/mobile) | `~58.0.12` | 58.0.12 | MIT | Loads the Arabic font files at start-up (task 3.2). |
| `expo-print` | runtime (apps/mobile) | `~58.0.9` | 58.0.9 | MIT | Creates the sales invoice PDF on Android and opens the print dialog on Web and Windows (task 5.2.3, apps/mobile/src/SalesHistoryScreen.tsx). |
| `expo-secure-store` | runtime (apps/mobile) | `~58.0.3` | 58.0.3 | MIT | Device secret store for the database key, audit key, checkpoint and session token (docs/security/SECRETS-INVENTORY.md). |
| `expo-sharing` | runtime (apps/mobile) | `~58.0.24` | 58.0.24 | MIT | Opens the Android share sheet for the generated invoice PDF (task 5.2.3). |
| `expo-sqlite` | runtime (apps/mobile) | `~58.0.18` | 58.0.18 | MIT | Local SQLite database, built with SQLCipher encryption (useSQLCipher in apps/mobile/app.json). |
| `hash-wasm` | runtime (apps/mobile, packages/core) | `^4.13.0` | 4.13.0 | MIT | Argon2id (WebAssembly) password hashing engine for the web version, used only by apps/mobile/src/argon2.web.ts; also a dev dependency of @sis/core for the real-vector test. Review: docs/security/ARGON2ID-WEB-LIBRARY.md (task 3.16.4). |
| `react` | runtime (apps/mobile) | `19.3.0` | 19.3.0 | MIT | UI library (stack decision in docs/SPEC.md). |
| `react-dom` | runtime (apps/mobile) | `19.3.0` | 19.3.0 | MIT | Renders React in the browser for the web version (task 3.16.2). Same version as react. |
| `react-native` | runtime (apps/mobile) | `0.88.1` | 0.88.1 | MIT | Native UI runtime for Android (stack decision in docs/SPEC.md). |
| `react-native-web` | runtime (apps/mobile) | `^0.21.4` | 0.21.4 | MIT | Runs the React Native screens in a browser for the web version (task 3.16.2). The web keeps no encryption guarantee: see packages/ui/src/web-platform.ts. |
| `typescript` | dev (., apps/mobile, packages/core, packages/db, packages/ui) | `^5.6.3`, `~6.0.3` | 5.9.3, 6.0.3 | Apache-2.0 | Type checker for every workspace. Two ranges are in use: ^5.6.3 (root, core, db, ui) and ~6.0.3 (mobile). |
| `vitest` | dev (packages/core) | `^2.1.8` | 2.1.9 | MIT | Test runner for @sis/core. |

## pnpm audit

Run on 2026-12-16. Records what the registry knew on that day; it must be repeated before each release (task 12.4).

### All dependencies

Command: `pnpm audit --json`

Result: 17 advisories (critical 3, high 1, moderate 12, low 1, info 0).

| Package | Severity | Advisory | Patched in |
|---|---|---|---|
| @vitest/mocker | moderate | GHSA-82fw-gwwq-j7x9 Vitest: Path Traversal / Arbitrary File Read via @vitest/mocker Redirect Mock | >=4.1.11 |
| @vitest/mocker | moderate | GHSA-qxg6-89mg-rqv8 Vitest: Code injection via unauthenticated manual mock registration | >=4.1.12 |
| esbuild | moderate | GHSA-67mh-4wv8-2f99 esbuild enables any website to send any requests to the development server and read the response | >=0.25.0 |
| minimatch | moderate | GHSA-c859-jr93-m5j4 minimatch: minimatch.escape() output matches more or less than the literal input | >=11.0.8 |
| minimatch | moderate | GHSA-g3hv-75wg-m249 minimatch has potential denial of service via globparts amplification | >=11.0.1 |
| tinypool | critical | GHSA-5gmw-xhrv-c9v3 Tinypool: Prototype Pollution gadget in worker options leads to Remote Code Execution | >=2.1.1 |
| tinypool | critical | GHSA-85c8-ppgw-ccpr Tinypool: Prototype Pollution Gadget to RCE in run() options | >=2.1.2 |
| vite | moderate | GHSA-4w7w-66w2-5vf9 Vite Vulnerable to Path Traversal in Optimized Deps  .map  Handling | >=6.4.2 |
| vite | high | GHSA-587h-7wmj-h5pm launch-editor:  fs.existsSync()  existence check can be bypassed on Windows | >=6.4.4 |
| vite | moderate | GHSA-698v-4r3x-3vcv launch-editor: escapeCmdArgs() omits % escaping on Windows | >=6.4.4 |
| vite | low | GHSA-9jrq-w75r-8gcw Vite: Cross origin script execution through Vite custom middleware | >=6.4.4 |
| vite | moderate | GHSA-fx2h-pf6j-xcff vite:  server.fs.deny  bypass on Windows alternate paths | >=6.4.3 |
| vite | moderate | GHSA-r825-w8mm-5pxw launch-editor: Editor CLI flag misinterpretation causing arbitrary command execution for some editors | >=6.4.4 |
| vite | moderate | GHSA-rq7h-c2jc-7f22 Vite: Files outside  server.fs.allow  could be served when project paths match system paths on non-Windows machine | >=6.4.4 |
| vite | moderate | GHSA-v6wh-96g9-6wx3 launch-editor: NTLMv2 hash disclosure via UNC path handling on Windows | >=6.4.3 |
| vitest | critical | GHSA-5xrq-8626-4rwp When Vitest UI server is listening, arbitrary file can be read and executed | >=3.2.6 |
| vitest | moderate | GHSA-82fw-gwwq-j7x9 Vitest: Path Traversal / Arbitrary File Read via @vitest/mocker Redirect Mock | >=4.1.11 |

### Production dependencies only

Command: `pnpm audit --prod --json`

Result: 2 advisories (critical 0, high 0, moderate 2, low 0, info 0).

| Package | Severity | Advisory | Patched in |
|---|---|---|---|
| minimatch | moderate | GHSA-c859-jr93-m5j4 minimatch: minimatch.escape() output matches more or less than the literal input | >=11.0.8 |
| minimatch | moderate | GHSA-g3hv-75wg-m249 minimatch has potential denial of service via globparts amplification | >=11.0.1 |

