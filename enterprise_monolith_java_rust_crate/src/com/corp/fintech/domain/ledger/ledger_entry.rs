// Generated deterministically by ALCHEMI Compiler Pipeline (Lexer -> AST -> Typed IR -> Rust)
// Source package: com.corp.fintech.domain.ledger
use serde::{Deserialize, Serialize};
use crate::com::corp::fintech::domain::account::account_entity::AccountEntity;
use crate::com::corp::fintech::common::time::date_adapter::DateAdapter;
// Cross-module dependencies: AccountEntity, DateAdapter

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LedgerEntry {
    account: Option<AccountEntity>,
    delta: f64,
    date_adapter: DateAdapter,
}

impl LedgerEntry {
    pub fn new() -> Self {
        Self {
            account: None,
            delta: 0.0,
            date_adapter: DateAdapter::new(),
        }
    }

    pub fn format_timestamp(&self, y: i32, m: i32, d: i32) -> String {
        self.date_adapter.to_legacy_gmt(y, m, d)
    }
}

impl Default for LedgerEntry {
    fn default() -> Self {
        Self::new()
    }
}
