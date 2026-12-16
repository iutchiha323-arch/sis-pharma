# Pharmacy identity and document templates — manual check

**Task:** 5.1  
**Automated tests:** run by `pnpm test`  
**Status:** NOT RUN — automated tests do not claim a visual/device check.

## Android phone and tablet
- [ ] A user with `settings.view` can open and view the pharmacy identity and templates.
- [ ] A user without `settings.manage` cannot edit or save them.
- [ ] A user with `settings.manage` can update the pharmacy name, address and phone; the changes remain after closing and reopening the app.
- [ ] The currency is visible but cannot be changed on this screen.
- [ ] All six document types expose style, paper size, address/phone visibility and footer settings.
- [ ] Template settings remain after closing and reopening the app.
- [ ] A stale screen receives a conflict message and does not overwrite a newer save.
- [ ] Arabic RTL, English, all four appearance modes, keyboard and scrolling remain usable.

## Web
- [ ] Repeat identity and template persistence checks in the browser build.
- [ ] Check read-only permissions and conflict handling.
- [ ] Check keyboard focus, RTL and the four appearance modes.

## Windows
- [ ] Repeat identity and template persistence checks in the Windows build.
- [ ] Check read-only permissions and conflict handling.
- [ ] Check Arabic RTL, English and the four appearance modes.

## Scope confirmation
- [ ] No PDF generation or printing is claimed by task 5.1; those are later tasks.
- [ ] No logo upload, tax number or website is claimed; the current schema does not define those fields.
- [ ] Record the platform, build/commit, date and actual result before changing STATUS from NOT RUN.
