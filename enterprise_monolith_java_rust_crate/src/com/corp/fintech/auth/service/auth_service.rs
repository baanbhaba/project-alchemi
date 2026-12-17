// Generated deterministically by ALCHEMI Compiler Pipeline (Lexer -> AST -> Typed IR -> Rust)
// Source package: com.corp.fintech.auth.service
use serde::{Deserialize, Serialize};
use crate::com::corp::fintech::auth::session::token_store::TokenStore;
use crate::com::corp::fintech::common::crypto::legacy_cipher::LegacyCipher;
// Cross-module dependencies: TokenStore, LegacyCipher

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthService {
    token_store: TokenStore,
    cipher: LegacyCipher,
}

impl AuthService {
    pub fn new() -> Self {
        Self {
            token_store: TokenStore::new(),
            cipher: LegacyCipher::new(),
        }
    }

    pub fn authenticate(&mut self, user_id: &str, raw_password: &str) -> Result<bool, String> {
        let hashed: String = self.cipher.digest(raw_password)?;
        self.token_store.save_token(user_id, &hashed);
        Ok(hashed.len() > 0)
    }
}

impl Default for AuthService {
    fn default() -> Self {
        Self::new()
    }
}
