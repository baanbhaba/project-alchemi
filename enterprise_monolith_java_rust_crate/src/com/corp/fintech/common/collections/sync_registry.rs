// Generated deterministically by ALCHEMI Compiler Pipeline (Lexer -> AST -> Typed IR -> Rust)
// Source package: com.corp.fintech.common.collections
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncRegistry {
    keys: Vec<String>,
    store: std::collections::HashMap<String, serde_json::Value>,
}

impl SyncRegistry {
    pub fn new() -> Self {
        Self {
            keys: Vec::new(),
            store: std::collections::HashMap::new(),
        }
    }

    pub fn register(&mut self, key: String, val: serde_json::Value) {
        self.keys.push(key.clone());
        self.store.insert(key.clone(), val);
    }

    pub fn lookup(&self, key: &str) -> serde_json::Value {
        self.store.get(key).cloned().unwrap_or_default()
    }
}

impl Default for SyncRegistry {
    fn default() -> Self {
        Self::new()
    }
}
