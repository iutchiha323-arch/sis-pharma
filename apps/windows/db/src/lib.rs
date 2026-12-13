//! Task 3.18.2: the SQLCipher database layer of the Windows app (open, exec, query, run, close), without any Tauri code.
//! `apps/windows/app` wraps it in Tauri commands; the tests of this crate run on any system with `cargo test`
//! (the owner runs them in Codespaces; the workflow `Windows app` runs them on a Windows runner).
#![forbid(unsafe_code)]

mod database;
mod error;
mod guard;
mod value;

pub use database::{Database, KeySource, KeyStoreNotReady, DATABASE_FILE};
pub use error::DbError;
pub use guard::check_sql;
pub use serde_json::{Map, Value};
