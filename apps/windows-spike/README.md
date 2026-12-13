# Windows spike (task 3.17)

Not the Windows app. It answers: does SQLCipher work on Windows inside Tauri 2?
- `cipher-check`: the encryption code and its tests (`cargo test`).
- `tauri-shell`: an empty Tauri 2 window that links the same code, to prove they build together.
Run both on a real Windows runner: Actions tab -> "Windows cipher check" -> Run workflow. Decision and results: docs/windows/WINDOWS-FRAMEWORK.md.
