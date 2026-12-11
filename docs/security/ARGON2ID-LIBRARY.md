# Argon2id library (task 2.6.1)

## Decision
`com.lambdapioneer.argon2kt:argon2kt:1.6.0` (MIT), wrapped by a local Expo module
that is written in task 2.6.3.

## Verified automatically (`scripts/verify-argon2-lib.py`)
- checksum matches Maven Central
- MIT license declared in POM
- arm64-v8a and armeabi-v7a included
- no OpenSSL inside (no clash with SQLCipher)
- 64-bit libraries support 16 KB pages
- minSdkVersion: 21
- SHA-256 of the AAR: `38a145241b70a0ad1d0af10732394428f46106e637c2e946a63e2afd7dd3b5d2`

## Rejected options
- `react-native-quick-crypto`: bundles OpenSSL; a `libcrypto.so` clash with SQLCipher
  on Android has been reported.
- Pure JavaScript Argon2id: too slow on Hermes for a login screen.
- Young single-purpose npm wrappers: little usage history for a security dependency.

## Not verified yet
- Android build and execution on a real device (tasks 2.6.3 and 3.6).
- Web and Windows implementations (stage 3).
- Hashing parameters (chosen in task 2.6.2 and measured on a device).

## Android engine (task 2.6.3)
- Local Expo module `apps/mobile/modules/sis-argon2` (Kotlin, wraps argon2kt 1.6.0). Autolinked from `modules/`.
- JS bridge and its tests: `packages/core/src/argon2-native.ts`. Bytes cross as hex; limits are checked on both sides.
- Not verified until the APK is built and `verify-argon2.ts` passes on a real device
  (reference vector, timing of the default parameters, right/wrong password).
