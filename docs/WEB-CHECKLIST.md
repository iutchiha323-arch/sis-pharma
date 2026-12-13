# Web check list (task 3.16.6)

STATUS: NOT RUN. Nothing of the web version has been opened in a browser yet: the Node tests only prove what the code decides, not how it looks or
behaves in a browser. Run this list once, then report each line as PASS or FAIL, with the browser name and version. A FAIL is a new task, not a
reason to hide the line.

## Start (Codespaces)
1. Open a SECOND terminal (keep the first one free). Run: `cd apps/mobile && pnpm exec expo start --web --port 8081`
2. When it says the bundle is ready, open port 8081 from the Ports tab in Chrome or Edge (current version), in a normal window.
   The first bundle takes a minute or more. Stop the server with Ctrl+C in that terminal when you finish.
3. Use the Android build for Android checks. This list is for the web only.

## A. The browser can run the database
Open the DevTools console and run each line. Expected answer after the arrow.
- `crossOriginIsolated` -> `true`
- `typeof SharedArrayBuffer` -> `"function"`
- `typeof navigator.storage.getDirectory` -> `"function"` (the private file system, OPFS)
- `isSecureContext` -> `true`
If one fails the app shows only the fixed "could not open the database" message (no reason is shown): write down which line failed.

## B. First screens and the limits notice
- First run: the owner setup opens, and ABOVE the form there is a warning card titled "قيود نسخة الويب" with these lines: not encrypted,
  no secure store, the session ends when the page is closed or reloaded, data may be lost if site data is cleared, one window at a time,
  the browser may be reachable by others, do not use on a device you do not trust.
- No line says the data is encrypted.
- Create the owner, sign out, and the sign-in screen shows the same card. A wrong password gives the usual message, a right one enters.
- On Android (APK) the card does not appear.

## C. Direction and language
- DevTools, Elements: the root is `<html lang="ar" dir="rtl">`. Labels, the form, the buttons and the two pickers read right to left.
- Press the language button: the root becomes `lang="en" dir="ltr"`, the layout mirrors, the card is in English, and NO "restart" banner shows
  (in either language).
- Reload the page: the language you chose is remembered and the root has the matching `lang` and `dir` as soon as the page is up.
- In the signed-in screen the navigation bar or side rail sits on the correct side for the direction (the rail on the right in Arabic).
- English: check that labels and messages are aligned to the START of the line (left). Write down anything aligned to the wrong side.

## D. Keyboard (Tab)
- Click on an empty part of the page, then press Tab. Every stop shows a ring (a 2 px outline with a small gap, outside the control):
  language button, each appearance option, the show/hide button of the password, the sign-in button, and (signed in) each navigation item.
- Shift+Tab goes back in the reverse order. Enter and Space press a focused button or option.
- The ring is visible in all four modes (Day, Night, Black, White) on the page and on the cards.
- The ring is not cut off by its card or list, and showing it does not move anything.
- A text field shows its own thicker border when focused and NO second browser outline on top of it.
- Enter inside the password field signs in. Enter inside the username field moves to the password.

## E. Mouse
- Click a button, an option or the language button: NO ring appears after a click.
- After a click, press Tab: the next control shows a ring.
- The pointer is a hand over every pressable control. A disabled or busy button does not react.

## F. What the browser keeps
- DevTools, Application, Local storage: only `sis.language` and `sis.theme.mode`. No key, token or password.
- Session storage: empty. Cookies: none from the app.
- Sign in, then reload the page: the sign-in screen opens (the session lives in memory only), with the "session ended" message if it shows one.
- Create the owner, reload, and close the whole browser, then open the page again: the setup does NOT come back (the data is kept in the
  browser's private file system). Application, Storage shows some usage.

## G. Two windows
- With the app open in one tab, open the same address in a second tab: the second tab shows the fixed "could not open the database" message and
  does not change any data. The first tab keeps working. Close the first tab, press Retry in the second: it opens.

## H. Record only (no pass or fail)
- A private window: does the app open, and does the language or mode choice stay after a reload?
- Firefox and Safari: does it open? (SQLite WASM needs cross-origin isolation and the private file system.)
- While a password is checked (Argon2id runs on the main thread) the page may freeze for a moment: how long, on this computer?

## Not covered by this list
Screen readers, phones and tablets in a browser, the headers a production host must send (task 12.7), a strict Content-Security-Policy
(`wasm-unsafe-eval` is needed), and encryption (the web version has none).
