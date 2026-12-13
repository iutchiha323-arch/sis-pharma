// Task 3.18.1: the first Windows app. A Tauri 2 window that shows the web export of apps/mobile (apps/mobile/dist).
// Task 3.18.2: it now also holds the encrypted database layer and offers five commands to the page (src/commands.rs): open, exec, query, run, close.
// Task 3.18.3: the database key comes from Windows Credential Manager (crate `sis-windows-keystore`); it never leaves Rust.
// The page cannot use the commands yet: the TypeScript bridge is 3.18.4.
// Task 3.18.4.2: three more commands (src/secret_api.rs) keep the session token, the audit key and the audit checkpoints in Credential Manager.
// At start it writes the SQLCipher version linked into this program in the window title, so the owner can read it on a real PC.
// Not verified on a real Windows PC yet.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod secret_api;

use sis_windows_db::Database;
use tauri::Manager;

fn main() {
    let app = tauri::Builder::default()
        .manage(Database::new(sis_windows_keystore::system_key_source()))
        .manage(sis_windows_keystore::system_secret_vault())
        .invoke_handler(tauri::generate_handler![
            commands::db_open,
            commands::db_exec,
            commands::db_query,
            commands::db_run,
            commands::db_close,
            secret_api::secret_get,
            secret_api::secret_set,
            secret_api::secret_delete
        ])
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
        .build(tauri::generate_context!())
        .expect("error while building SIS PHARMA");
    app.run(|handle, event| {
        // Closing the database folds the WAL file into the main file. The data is safe without it (synchronous = FULL); this only tidies.
        if let tauri::RunEvent::Exit = event {
            let _ = handle.state::<Database>().close();
        }
    });
}
