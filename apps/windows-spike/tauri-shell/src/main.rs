// Task 3.17 spike: an empty Tauri 2 window whose only command reports the SQLCipher version linked into this program.
// It proves that Tauri and SQLCipher (with its OpenSSL) build and link together on Windows. It is NOT the Windows app (3.18).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[tauri::command]
fn cipher_selfcheck() -> String {
    match sis_cipher_check::build_cipher_version() {
        Some(version) => format!("SQLCipher {version}"),
        None => "SQLCipher is NOT available".to_string(),
    }
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![cipher_selfcheck])
        .run(tauri::generate_context!())
        .expect("error while running the spike");
}
