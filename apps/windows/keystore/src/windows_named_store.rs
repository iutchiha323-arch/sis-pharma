//! Task 3.18.4.2. The named secrets in Windows Credential Manager, through the `keyring` crate (same crate and feature as `windows_store.rs`).
//! Compiled on Windows only. Each name is its own credential: service `SIS PHARMA`, account `secret-v1.<name>` (see `credential_account`).
//! The names reaching this file were already checked by `SecretVault`; this file only stores.
//! Same limits as the database key store: Windows encrypts the credential for the signed-in Windows user; another program running as
//! that user, or an administrator, can still read it.
use crate::named_store::{credential_account, NamedSecretStore};
use crate::store::StoreError;
use keyring::Entry;

pub struct WindowsNamedStore {
    service: String,
}

impl WindowsNamedStore {
    /// `service` is `SERVICE` in the program; tests use their own service name so they never touch a real installation.
    pub fn new(service: &str) -> WindowsNamedStore {
        WindowsNamedStore { service: service.to_string() }
    }

    fn entry(&self, name: &str) -> Result<Entry, StoreError> {
        Entry::new(&self.service, &credential_account(name)).map_err(|_| StoreError)
    }
}

impl NamedSecretStore for WindowsNamedStore {
    fn read(&self, name: &str) -> Result<Option<String>, StoreError> {
        match self.entry(name)?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err(StoreError),
        }
    }

    fn write(&self, name: &str, value: &str) -> Result<(), StoreError> {
        self.entry(name)?.set_password(value).map_err(|_| StoreError)
    }

    fn remove(&self, name: &str) -> Result<(), StoreError> {
        match self.entry(name)?.delete_credential() {
            Ok(()) => Ok(()),
            Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(StoreError),
        }
    }
}
