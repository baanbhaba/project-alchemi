// Generated deterministically by ALCHEMI Compiler Pipeline (Lexer -> AST -> Typed IR -> Rust)
// Source package: com.corp.fintech.domain.account
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AccountEntity {
    account_id: Option<String>,
    balance: f64,
    frozen: bool,
}

impl AccountEntity {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn get_account_id(&self) -> Option<&str> {
        self.account_id.as_deref()
    }

    pub fn get_balance(&self) -> f64 {
        self.balance
    }

    pub fn is_frozen(&self) -> bool {
        self.frozen
    }
}
