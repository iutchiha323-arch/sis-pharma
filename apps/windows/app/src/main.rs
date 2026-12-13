// Task 3.18.1: the first Windows app. A Tauri 2 window that shows the web export of apps/mobile (apps/mobile/dist).
// It has NO commands: the page cannot call any Rust code yet. The encrypted database, the key store and the bridge come in 3.18.2 to 3.18.4.
// At start it only writes the SQLCipher version linked into this program in the window title, so the owner can read it on a real PC.
// Not verified on a real Windows PC yet.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::Manager;

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let title = match sis_cipher_check::build_cipher_version() {
                Some(version) => format!("SIS PHARMA (preview) - SQLCipher {version}"),
                None => "SIS PHARMA (preview) - SQLCipher is NOT available".to_string(),
            };
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_title(&title);
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running SIS PHARMA");
}
