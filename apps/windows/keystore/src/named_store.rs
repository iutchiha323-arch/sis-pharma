//! A store of NAMED secret texts: read, write, remove by name. The page-facing secrets of task 3.18.4.2 (the session token, the audit key,
//! the audit checkpoints) live in one of these. It knows nothing about which names are allowed: `secrets.rs` decides that before any call.
//! The database key does NOT live here: it has its own single-value store (`store.rs`) and the page can never name it.
//! `StoreError` carries no text on purpose (see `store.rs`).
use crate::store::StoreError;

/// The start of the Credential Manager account of every named secret. `v1` is the format of the stored value.
/// It differs from the account of the database key (`database-key-v1`), so the two kinds can never be the same credential.
pub const SECRET_ACCOUNT_PREFIX: &str = "secret-v1.";

/// The Credential Manager account for a secret name, e.g. `sis.session` -> `secret-v1.sis.session`.
pub fn credential_account(name: &str) -> String {
    format!("{SECRET_ACCOUNT_PREFIX}{name}")
}

pub trait NamedSecretStore: Send + Sync {
    /// The stored text, or `None` when nothing is stored under this name.
    fn read(&self, name: &str) -> Result<Option<String>, StoreError>;
    /// Stores the text under the name, replacing what was there.
    fn write(&self, name: &str, value: &str) -> Result<(), StoreError>;
    /// Removes the text. Removing when nothing is stored is not an error.
    fn remove(&self, name: &str) -> Result<(), StoreError>;
}

/// A store that refuses everything. It is the store on any system but Windows (the program is only built on Windows), so a secret is
/// never kept in a file or in memory there by accident.
pub struct NoNamedStore;

impl NamedSecretStore for NoNamedStore {
    fn read(&self, _name: &str) -> Result<Option<String>, StoreError> {
        Err(StoreError)
    }

    fn write(&self, _name: &str, _value: &str) -> Result<(), StoreError> {
        Err(StoreError)
    }

    fn remove(&self, _name: &str) -> Result<(), StoreError> {
        Err(StoreError)
    }
}
