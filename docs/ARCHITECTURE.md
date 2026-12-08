# SIS PHARMA - Architecture (Stage 1)

## Repository layout
- packages/core: pure business logic (TypeScript, no UI, no DB). Unit-tested with Vitest.
- docs/SPEC.md: master requirements v2.1 (condensed).
- .github/workflows/ci.yml: CI (install, typecheck, test).

## Decisions
- Package manager: pnpm 9 workspaces. Node >= 22.
- TypeScript strict mode, shared tsconfig.base.json.
- Business logic lives in packages/core and is platform-independent.
- Logging: injectable logger in packages/core (no secrets in log context).
- Environment: .env.example only; real .env files are git-ignored.
- Central server (FastAPI/PostgreSQL) is deferred to Stage 13 per spec; the local app comes first.
- App shells (Expo / React Native, Tauri) are deferred to Stage 3, and Tauri until SQLCipher compatibility is validated (Stage 2).
- Dependency verification (maintenance, license, compatibility) is done per dependency when it is introduced, starting in Stage 2.

## Stage status
- Stage 1: foundation complete: workspace, strict TypeScript, CI, logging, FEFO allocation with unit tests.
- Stage 2.1: database architecture draft in docs/db/DATABASE-ARCHITECTURE.md (pending owner approval).
- Not implemented: database, security, UI, backend, sync, licensing.
