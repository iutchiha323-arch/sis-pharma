# SIS PHARMA
Offline-first pharmacy management platform. Full spec in docs/SPEC.md.

## Run
pnpm install
pnpm typecheck
pnpm test

## Web (browser check)
The web version has not been run in a browser yet. What to run and what to expect: docs/WEB-CHECKLIST.md

## POS screen (device check)
The POS screen logic is tested on real storage; the screen has not been run on a device yet. What to run and what to expect: docs/POS-CHECKLIST.md

## POS payment flow check (task 4.23.5)
The full payment route is tested on real storage. Device, browser and Windows checks: docs/POS-PAYMENTS-CHECKLIST.md

## Sales returns check (task 4.25)
The sale-return service is covered by real SQLite integration tests. Android, Web and Windows manual checks: docs/SALES-RETURNS-CHECKLIST.md

## Sales history and invoice detail check (task 4.24.5)
The read-only history/detail route has automated source and real-storage checks. Android, Web and Windows interaction still requires a person to run and record the checklist: `docs/SALES-HISTORY-CHECKLIST.md`.

## Supplier purchase returns check (task 4.26)
The supplier-return service is covered by core and real-SQLite tests. Android, tablet, Web and Windows interaction still requires a person to run and record the checklist: `docs/PURCHASE-RETURNS-CHECKLIST.md`.

## Dashboard chart and alerts (task 4.28)

The chart and permission-aware stock/expiry alerts are read-only. Manual Android, Web and Windows checks are recorded in `docs/DASHBOARD-CHECKLIST.md` (status remains NOT RUN until completed).

## Pharmacy identity and document templates (task 5.1)
The pharmacy identity and reusable document-template settings are stored locally and tested with real SQLite. PDF generation, printing and file upload are later tasks. Manual Android, Web and Windows checks: `docs/PHARMACY-DOCUMENTS-CHECKLIST.md`.

## Visual refresh part 1
Sidebar, workspace width and dashboard tiles follow the approved design. Manual device checks: `docs/UI-VISUAL-CHECKLIST.md` (status NOT RUN).
