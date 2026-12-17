// Generated deterministically by ALCHEMI Compiler Pipeline (Lexer -> AST -> Typed IR -> Rust)
// Source package: com.corp.fintech.domain.ledger
use serde::{Deserialize, Serialize};
use crate::com::corp::fintech::domain::ledger::ledger_entry::LedgerEntry;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LedgerRepository {
    entries: Vec<LedgerEntry>,
    totals: std::collections::HashMap<String, f64>,
}

impl LedgerRepository {
    pub fn new() -> Self {
        Self {
            entries: Vec::new(),
            totals: std::collections::HashMap::new(),
        }
    }

    pub fn append(&mut self, account_id: String, entry: LedgerEntry, amount: f64) {
        self.entries.push(entry);
        self.totals.insert(account_id.clone(), self.totals.get(&account_id).cloned().unwrap_or(0.0) + amount);
    }

    pub fn get_total(&self, account_id: &str) -> Option<f64> {
        self.totals.get(account_id).cloned()
    }
}

impl Default for LedgerRepository {
    fn default() -> Self {
        Self::new()
    }
}
