//! The person's own secrets (their AI provider's key, their NAS password) in the operating system's credential store: Windows Credential
//! Manager, the macOS Keychain or the Linux Secret Service, through the `keyring` crate (MIT OR Apache-2.0; owner
//! approved 1 Dec 2026). PRODUCT-SPEC §5: "Keys live in the OS credential store, never in a project backup."
//!
//! Only a fixed list of names can be stored (`ALLOWED`), all under one service name, so the page can never read or
//! overwrite another program's entries. A value is never logged, never put in an error message and never returned by
//! anything but `secret_get`. Desktop only: on a phone or tablet the page keeps the key for this session only
//! (`src/providers/secretStore.ts`) until the iOS Keychain / Android Keystore are wired.
#![cfg_attr(mobile, allow(dead_code))]

/// The service name every entry is filed under in the credential store.
pub const SERVICE: &str = "app.kestrel.desktop";

/// The only names the page may use. Add a name here, and in `SecretName` in `src/providers/secretStore.ts`, together.
pub const ALLOWED: &[&str] = &[
    "ai.byo.key",
    "nas.webdav.password",
    // Bring your own AI: one key per provider (src/providers/byoSettings.ts).
    "ai.byo.key.gemini",
    "ai.byo.key.openai",
    "ai.byo.key.anthropic",
    "ai.byo.key.mistral",
    "ai.byo.key.openrouter",
    "ai.byo.key.custom",
];

/// A provider key is a few hundred characters at most; anything far larger is a mistake, not a key.
pub const MAX_VALUE_BYTES: usize = 8 * 1024;

/// Errors in plain words. None of them carries the value.
#[derive(Debug, PartialEq, Eq)]
pub enum SecretError {
    UnknownName,
    TooLarge,
    Unavailable(String),
}

impl std::fmt::Display for SecretError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            SecretError::UnknownName => write!(f, "This secret name isn't one InFlight keeps."),
            SecretError::TooLarge => write!(f, "This value is too large to be a key."),
            SecretError::Unavailable(why) => write!(f, "The system keychain isn't available: {why}"),
        }
    }
}

/// Where secrets are kept. The real one is the OS credential store; tests use a map.
pub trait SecretBackend {
    fn get(&self, name: &str) -> Result<Option<String>, SecretError>;
    fn set(&self, name: &str, value: &str) -> Result<(), SecretError>;
    fn delete(&self, name: &str) -> Result<(), SecretError>;
}

fn check_name(name: &str) -> Result<(), SecretError> {
    if ALLOWED.contains(&name) { Ok(()) } else { Err(SecretError::UnknownName) }
}

/// Reads a secret; `None` when nothing is stored under that name.
pub fn get(backend: &dyn SecretBackend, name: &str) -> Result<Option<String>, SecretError> {
    check_name(name)?;
    backend.get(name)
}

/// Stores a secret, replacing any earlier one. An empty value removes it, so an empty key is never kept.
pub fn set(backend: &dyn SecretBackend, name: &str, value: &str) -> Result<(), SecretError> {
    check_name(name)?;
    if value.len() > MAX_VALUE_BYTES {
        return Err(SecretError::TooLarge);
    }
    if value.is_empty() {
        return backend.delete(name);
    }
    backend.set(name, value)
}

/// Removes a secret. Removing one that isn't there is not an error.
pub fn delete(backend: &dyn SecretBackend, name: &str) -> Result<(), SecretError> {
    check_name(name)?;
    backend.delete(name)
}

/// The operating system's credential store.
#[cfg(desktop)]
pub struct OsKeychain;

#[cfg(desktop)]
impl OsKeychain {
    fn entry(name: &str) -> Result<keyring::Entry, SecretError> {
        // Only the kind of failure is reported, never the value.
        keyring::Entry::new(SERVICE, name).map_err(|e| SecretError::Unavailable(kind_of(&e)))
    }
}

#[cfg(desktop)]
fn kind_of(error: &keyring::Error) -> String {
    match error {
        keyring::Error::PlatformFailure(_) => "platform failure".into(),
        keyring::Error::NoStorageAccess(_) => "no access to the credential store".into(),
        keyring::Error::NoEntry => "no entry".into(),
        keyring::Error::BadEncoding(_) => "stored value is not text".into(),
        keyring::Error::TooLong(_, _) => "too long".into(),
        keyring::Error::Invalid(_, _) => "invalid entry".into(),
        keyring::Error::Ambiguous(_) => "more than one entry".into(),
        _ => "unknown".into(),
    }
}

#[cfg(desktop)]
impl SecretBackend for OsKeychain {
    fn get(&self, name: &str) -> Result<Option<String>, SecretError> {
        match Self::entry(name)?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(SecretError::Unavailable(kind_of(&e))),
        }
    }
    fn set(&self, name: &str, value: &str) -> Result<(), SecretError> {
        Self::entry(name)?.set_password(value).map_err(|e| SecretError::Unavailable(kind_of(&e)))
    }
    fn delete(&self, name: &str) -> Result<(), SecretError> {
        match Self::entry(name)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(SecretError::Unavailable(kind_of(&e))),
        }
    }
}

// Blocking: the credential store may show a system prompt (macOS) or wait on D-Bus (Linux), so these run off the main thread.
#[cfg(desktop)]
#[tauri::command]
pub async fn secret_get(name: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || get(&OsKeychain, &name).map_err(|e| e.to_string()))
        .await
        .map_err(|_| "The keychain task stopped.".to_string())?
}

#[cfg(desktop)]
#[tauri::command]
pub async fn secret_set(name: String, value: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || set(&OsKeychain, &name, &value).map_err(|e| e.to_string()))
        .await
        .map_err(|_| "The keychain task stopped.".to_string())?
}

#[cfg(desktop)]
#[tauri::command]
pub async fn secret_delete(name: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || delete(&OsKeychain, &name).map_err(|e| e.to_string()))
        .await
        .map_err(|_| "The keychain task stopped.".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::collections::HashMap;

    #[derive(Default)]
    struct Memory(RefCell<HashMap<String, String>>);
    impl SecretBackend for Memory {
        fn get(&self, name: &str) -> Result<Option<String>, SecretError> { Ok(self.0.borrow().get(name).cloned()) }
        fn set(&self, name: &str, value: &str) -> Result<(), SecretError> {
            self.0.borrow_mut().insert(name.into(), value.into());
            Ok(())
        }
        fn delete(&self, name: &str) -> Result<(), SecretError> {
            self.0.borrow_mut().remove(name);
            Ok(())
        }
    }

    #[test]
    fn stores_reads_and_removes_an_allowed_secret() {
        let store = Memory::default();
        assert_eq!(get(&store, "ai.byo.key"), Ok(None));
        set(&store, "ai.byo.key", "sk-test-1").unwrap();
        assert_eq!(get(&store, "ai.byo.key"), Ok(Some("sk-test-1".into())));
        set(&store, "ai.byo.key", "sk-test-2").unwrap();
        assert_eq!(get(&store, "ai.byo.key"), Ok(Some("sk-test-2".into())));
        delete(&store, "ai.byo.key").unwrap();
        assert_eq!(get(&store, "ai.byo.key"), Ok(None));
        // Removing again is fine.
        delete(&store, "ai.byo.key").unwrap();
    }

    #[test]
    fn keeps_the_nas_password_apart_from_the_ai_key() {
        let store = Memory::default();
        set(&store, "ai.byo.key", "sk-test").unwrap();
        set(&store, "nas.webdav.password", "nas-secret").unwrap();
        assert_eq!(get(&store, "nas.webdav.password"), Ok(Some("nas-secret".into())));
        delete(&store, "nas.webdav.password").unwrap();
        assert_eq!(get(&store, "ai.byo.key"), Ok(Some("sk-test".into())));
        assert_eq!(get(&store, "nas.webdav.password"), Ok(None));
    }

    #[test]
    fn refuses_names_outside_the_list() {
        let store = Memory::default();
        for name in ["", "other", "ai.byo.key ", "../ai.byo.key", "AI.BYO.KEY"] {
            assert_eq!(set(&store, name, "x"), Err(SecretError::UnknownName));
            assert_eq!(get(&store, name), Err(SecretError::UnknownName));
            assert_eq!(delete(&store, name), Err(SecretError::UnknownName));
        }
        assert!(store.0.borrow().is_empty());
    }

    #[test]
    fn an_empty_value_removes_and_an_oversized_one_is_refused() {
        let store = Memory::default();
        set(&store, "ai.byo.key", "sk-test").unwrap();
        set(&store, "ai.byo.key", "").unwrap();
        assert_eq!(get(&store, "ai.byo.key"), Ok(None));
        let huge = "k".repeat(MAX_VALUE_BYTES + 1);
        assert_eq!(set(&store, "ai.byo.key", &huge), Err(SecretError::TooLarge));
        assert_eq!(get(&store, "ai.byo.key"), Ok(None));
    }

    #[test]
    fn error_messages_never_carry_the_value() {
        let secret = "sk-very-secret-value";
        for error in [SecretError::UnknownName, SecretError::TooLarge, SecretError::Unavailable("platform failure".into())] {
            assert!(!error.to_string().contains(secret));
        }
        // The real store's error wording comes only from the error kind, never its payload.
        #[cfg(desktop)]
        {
            let wrapped = keyring::Error::Invalid(secret.into(), secret.into());
            assert!(!kind_of(&wrapped).contains(secret));
        }
    }
}
