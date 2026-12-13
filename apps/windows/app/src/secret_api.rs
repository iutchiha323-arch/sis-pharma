// Task 3.18.4.2: the three commands the page can call to keep its own secrets: the session token, the audit key and the audit checkpoints.
// Each one only calls `SecretVault` (apps/windows/keystore/src/secrets.rs), which allows exactly three name shapes and refuses a value of the
// wrong format. The database key is NOT reachable here: a name starting `dbkey.` is answered `not_allowed`, and no database command takes a key.
// Nothing prints or logs. An error carries a fixed code and fixed text, never the name, the value or what Windows said.
use serde::Serialize;
use sis_windows_keystore::{SecretError, SecretVault};
use tauri::State;

/// What the page receives when one of these commands fails. Same shape as the database commands' error (`code` and `message`).
#[derive(Serialize)]
pub struct SecretCommandError {
    code: &'static str,
    message: String,
}

impl From<SecretError> for SecretCommandError {
    fn from(error: SecretError) -> SecretCommandError {
        SecretCommandError { code: error.code(), message: error.message() }
    }
}

#[tauri::command(async)]
pub fn secret_get(name: String, vault: State<'_, SecretVault>) -> Result<Option<String>, SecretCommandError> {
    Ok(vault.get(&name)?)
}

#[tauri::command(async)]
pub fn secret_set(name: String, value: String, vault: State<'_, SecretVault>) -> Result<(), SecretCommandError> {
    vault.set(&name, &value)?;
    Ok(())
}

#[tauri::command(async)]
pub fn secret_delete(name: String, vault: State<'_, SecretVault>) -> Result<(), SecretCommandError> {
    vault.delete(&name)?;
    Ok(())
}
