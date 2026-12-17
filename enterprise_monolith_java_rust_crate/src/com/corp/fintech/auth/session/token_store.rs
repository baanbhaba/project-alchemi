// Generated deterministically by ALCHEMI Compiler Pipeline (Lexer -> AST -> Typed IR -> Rust)
// Source package: com.corp.fintech.auth.session
use serde::{Deserialize, Serialize};
use crate::com::corp::fintech::common::collections::sync_registry::SyncRegistry;
// Cross-module dependencies: SyncRegistry

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TokenStore {
    registry: SyncRegistry,
}

impl TokenStore {
    pub fn new() -> Self {
        Self {
            registry: SyncRegistry::new(),
        }
    }

    pub fn save_token(&mut self, user_id: &str, token: &str) {
        self.registry.register(user_id.to_string(), serde_json::json!(token));
    }

    pub fn get_token(&self, user_id: &str) -> serde_json::Value {
        self.registry.lookup(user_id)
    }
}

impl Default for TokenStore {
    fn default() -> Self {
        Self::new()
    }
}
