//! Task 3.18.3: where the database key of the Windows app lives.
//! - The key is 256 random bits (64 lowercase hex characters), made by the operating system's random source in Rust, kept in Windows
//!   Credential Manager, and read by Rust only. No command of the page returns it, takes it or names it (see `apps/windows/app/src/commands.rs`).
//! - A key is made only when there is NO database file with content. A database that exists while its key is gone is never "fixed" with a
//!   new key: opening answers `key_missing` and nothing is written (rule 9: nothing is silently overwritten or lost).
//! - A stored value that is not a valid key is refused (`key_invalid`) and left as it is.
//! - Everything here is tested on any system with an in-memory store; the Windows store is tested on the Windows runner.
//! - Task 3.18.4.2 adds the secrets the PAGE may keep (session token, audit key, audit checkpoints) in `secrets.rs`; the database key is not one of them.
#![forbid(unsafe_code)]

mod key_source;
mod named_store;
mod secrets;
mod store;
#[cfg(windows)]
mod windows_named_store;
#[cfg(windows)]
mod windows_store;

pub use key_source::{CredentialKeySource, RandomFn};
pub use named_store::{credential_account, NamedSecretStore, NoNamedStore, SECRET_ACCOUNT_PREFIX};
pub use secrets::{is_valid_value, kind_of, SecretError, SecretKind, SecretVault};
pub use store::{SecretStore, StoreError};
#[cfg(windows)]
pub use windows_named_store::WindowsNamedStore;
#[cfg(windows)]
pub use windows_store::WindowsCredentialStore;

use sis_windows_db::KeySource;

/// The name Windows shows in Credential Manager (Control Panel -> Credential Manager -> Windows Credentials).
pub const SERVICE: &str = "SIS PHARMA";
/// The account part of the credential. `v1` is the format of the stored value (64 lowercase hex characters).
pub const KEY_ACCOUNT: &str = "database-key-v1";

/// A key source that always refuses: used if Windows will not even create the credential handle.
#[cfg(windows)]
struct UnavailableKeySource;

#[cfg(windows)]
impl KeySource for UnavailableKeySource {
    fn key(&self) -> Result<String, sis_windows_db::DbError> {
        Err(sis_windows_db::DbError::KeyStoreFailed)
    }
}

/// The key source of the real program. On Windows: Credential Manager. On any other system there is no store, so opening answers
/// `key_store_not_ready` and touches no file (the Windows app is only built on Windows; this keeps `cargo check` honest elsewhere).
#[cfg(windows)]
pub fn system_key_source() -> Box<dyn KeySource> {
    match WindowsCredentialStore::new(SERVICE, KEY_ACCOUNT) {
        Ok(store) => Box::new(CredentialKeySource::new(Box::new(store))),
        Err(_) => Box::new(UnavailableKeySource),
    }
}

#[cfg(not(windows))]
pub fn system_key_source() -> Box<dyn KeySource> {
    Box::new(sis_windows_db::KeyStoreNotReady)
}

/// Task 3.18.4.2: the secrets the page may keep (session token, audit key, audit checkpoints). On Windows: one Credential Manager entry per
/// name, under the service `SIS PHARMA`. On any other system the store refuses everything (`store_failed`): no secret is kept anywhere else.
#[cfg(windows)]
pub fn system_secret_vault() -> SecretVault {
    SecretVault::new(Box::new(WindowsNamedStore::new(SERVICE)))
}

#[cfg(not(windows))]
pub fn system_secret_vault() -> SecretVault {
    SecretVault::new(Box::new(NoNamedStore))
}
