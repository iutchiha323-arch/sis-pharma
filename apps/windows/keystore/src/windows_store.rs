//! The Windows Credential Manager store, through the `keyring` crate (feature `windows-native`). Compiled on Windows only.
//! Windows encrypts the credential for the signed-in Windows user (DPAPI). What this does NOT give: protection from another program that
//! runs as the same Windows user (Credential Manager does not separate programs). It also does not stop an administrator.
use crate::store::{SecretStore, StoreError};
use keyring::Entry;

pub struct WindowsCredentialStore {
    entry: Entry,
}

impl WindowsCredentialStore {
    /// `service` and `account` name the credential. The program uses `SERVICE` and `KEY_ACCOUNT`; tests use their own names.
    pub fn new(service: &str, account: &str) -> Result<WindowsCredentialStore, StoreError> {
        match Entry::new(service, account) {
            Ok(entry) => Ok(WindowsCredentialStore { entry }),
            Err(_) => Err(StoreError),
        }
    }
}

impl SecretStore for WindowsCredentialStore {
    fn read(&self) -> Result<Option<String>, StoreError> {
        match self.entry.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err(StoreError),
        }
    }

    fn write(&self, value: &str) -> Result<(), StoreError> {
        self.entry.set_password(value).map_err(|_| StoreError)
    }

    fn remove(&self) -> Result<(), StoreError> {
        match self.entry.delete_credential() {
            Ok(()) => Ok(()),
            Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(StoreError),
        }
    }
}
