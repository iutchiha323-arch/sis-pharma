# SIS PHARMA - Master Spec (condensed, based on v2.1)

Full original spec is kept by the owner. This file holds the binding decisions.

## Product
Pharmacy management platform for independent pharmacies. Offline-first, modular, secure. Arabic RTL primary, English secondary. Platforms: Windows, Web, Android phones, Android tablets.

## Stack (to be validated per dependency)
- Frontend: React, TypeScript, React Native, Expo, Expo Router
- Windows: Tauri 2 (only after SQLCipher compatibility is tested)
- Backend: Python, FastAPI, REST, HTTPS (final stage only)
- Central DB: PostgreSQL. Local DB: SQLite + SQLCipher, UUID records, migrations, transactions
- Security: Argon2id, SecureStore, RBAC, HMAC-chained audit log, SHA-256 integrity

## Non-negotiable rules
1. Build a real working app, not a static prototype.
2. Never remove an approved requirement without explicit owner authorization.
3. No subscriptions or recurring payments. Licensing = owner-controlled activation codes with signed tokens (private key never in client).
4. Four appearance modes: Day, Night, Black, White. Default White. Centralized design tokens.
5. Brand is SIS PHARMA. Arabic RTL primary (Cairo or Tajawal font).
6. Offline operation before central sync. Server and sync are the final major stage.
7. Never invent medicine data or medical facts. Separate global drug catalog from local inventory.
8. AI is optional, disableable, never autonomous on sensitive actions.
9. Never silently overwrite conflicts. Never silently delete financial or inventory history (use reversal/adjustment).
10. No unverified security claims (encryption, sync, backup) without implementation and tests.
11. No pharmacy may access another pharmacy's data (tenant isolation).
12. Expired medicine must never be sold or dispensed. No negative stock unless explicitly configured.
13. License expiry must never delete or corrupt customer data; export and backup stay available.
14. Report honestly: completed / partial / not implemented.

## Core modules
Dashboard (SIS COMMAND), POS, Inventory (batches, expiry, FEFO), Purchasing, Suppliers, Finance and Accounting, Documents and vouchers (PDF/Excel/print), CRM, Analytics.
Advanced: Smart Location, Predict, Rescue (expiry loss), Transfer, Profit Radar, Watchtower (anomaly review, never accuse), ColdChain (future).
Medicine intelligence: Drug Library, Drug Profile, comparison (Pharmaceutical Equivalent / Related Product / Potential Therapeutic Alternative), no automatic substitution.
Also: Smart Alerts, WhatsApp (official API, queued offline), Cloud Vault and USB backup, Seller ID and audit log, Voice and OCR (draft then review), Data migration, License Guard and License Admin.

## Stages (binding order)
1 Foundation | 2 Database and security | 3 UI/UX design system | 4 Core pharmacy operations | 5 Finance and documents | 6 Advanced inventory and medicine | 7 Analytics and alerts | 8 Optional AI, voice, OCR | 9 Backup, restore, migration | 10 Licensing | 11 Platform integrations | 12 Local hardening and release | 13 Central server and sync

## Acceptance for release
Builds on all platforms, workflows persist, offline works, migrations work, calculations tested, permissions enforced, 4 themes, RTL consistent, backup restore tested, activation works, customer data recoverable, security tested, AI optional, sync tested, docs complete, no simulated feature presented as production.
