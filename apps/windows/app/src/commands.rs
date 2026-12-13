// Task 3.18.2: the five commands the page can call on the encrypted database. Each one only calls `sis-windows-db`.
// What is NOT here, on purpose: no command takes a key or a file path (the key comes from the Windows key store of 3.18.3, the file is always
// `sis-pharma.db` in the app data folder), no command returns a key, and nothing prints or logs.
// The page cannot reach them yet: the TypeScript side that calls them is task 3.18.4. `db_open` makes or reads the key in Credential Manager (3.18.3).
use serde::Serialize;
use sis_windows_db::{Database, DbError, Map, Value};
use tauri::{AppHandle, Manager, State};

/// What the page receives when a command fails. `code` is fixed; `message` is fixed text, except for `code == "sql"` where it is SQLite's own text.
#[derive(Serialize)]
pub struct CommandError {
    code: &'static str,
    message: String,
}

impl From<DbError> for CommandError {
    fn from(error: DbError) -> CommandError {
        CommandError { code: error.code(), message: error.message() }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenReply {
    cipher_version: String,
}

#[derive(Serialize)]
pub struct RunReply {
    changes: u64,
}

#[tauri::command(async)]
pub fn db_open(app: AppHandle, database: State<'_, Database>) -> Result<OpenReply, CommandError> {
    let folder = app.path().app_data_dir().map_err(|_| CommandError::from(DbError::OpenFailed))?;
    let cipher_version = database.open(&folder)?;
    Ok(OpenReply { cipher_version })
}

#[tauri::command(async)]
pub fn db_exec(sql: String, database: State<'_, Database>) -> Result<(), CommandError> {
    database.exec(&sql)?;
    Ok(())
}

#[tauri::command(async)]
pub fn db_query(sql: String, params: Option<Vec<Value>>, database: State<'_, Database>) -> Result<Vec<Map<String, Value>>, CommandError> {
    let rows = database.query(&sql, &params.unwrap_or_default())?;
    Ok(rows)
}

#[tauri::command(async)]
pub fn db_run(sql: String, params: Option<Vec<Value>>, database: State<'_, Database>) -> Result<RunReply, CommandError> {
    let changes = database.run(&sql, &params.unwrap_or_default())?;
    Ok(RunReply { changes })
}

#[tauri::command(async)]
pub fn db_close(database: State<'_, Database>) -> Result<(), CommandError> {
    database.close()?;
    Ok(())
}
