# SIS PHARMA - Architecture (Stage 1)

## Repository layout
- packages/core: pure business logic (TypeScript, no UI, no DB). Unit-tested with Vitest.
- docs/SPEC.md: master requirements v2.1.
- docs/parked/: files intentionally disabled until their stage (ci.yml).

## Decisions
- Package manager: pnpm 9 workspaces. Node >= 22.
- TypeScript strict mode, shared tsconfig.base.json.
- Business logic lives in packages/core and is platform-independent.
- Central server (FastAPI/PostgreSQL) is deferred to the final stage per spec.
- Windows (Tauri) deferred until SQLCipher compatibility is validated.

## Stage status
- Stage 1: foundation. Core FEFO allocation implemented and tested (6 tests).
- Not implemented: database, security, UI, backend, sync, licensing.
