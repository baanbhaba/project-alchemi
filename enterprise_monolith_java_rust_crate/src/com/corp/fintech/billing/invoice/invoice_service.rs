// Generated deterministically by ALCHEMI Compiler Pipeline (Lexer -> AST -> Typed IR -> Rust)
// Source package: com.corp.fintech.billing.invoice
use serde::{Deserialize, Serialize};
use crate::com::corp::fintech::billing::tax::tax_calculator::TaxCalculator;
use crate::com::corp::fintech::domain::ledger::ledger_repository::LedgerRepository;
use crate::com::corp::fintech::common::time::date_adapter::DateAdapter;
// Cross-module dependencies: TaxCalculator, LedgerRepository, DateAdapter

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InvoiceService {
    tax_calculator: TaxCalculator,
    ledger_repository: LedgerRepository,
    date_adapter: DateAdapter,
}

impl InvoiceService {
    pub fn new() -> Self {
        Self {
            tax_calculator: TaxCalculator::new(),
            ledger_repository: LedgerRepository::new(),
            date_adapter: DateAdapter::new(),
        }
    }

    pub fn issue_invoice(&self, account_id: &str, amount: f64) -> String {
        let tax: i32 = self.tax_calculator.compute_rounded_cents(amount);
        let ts: String = self.date_adapter.to_legacy_gmt(2026, 11, 10);
        format!("{}:{}:{}:{}", account_id, tax, ts, self.ledger_repository.get_total(account_id).unwrap_or(0.0))
    }
}

impl Default for InvoiceService {
    fn default() -> Self {
        Self::new()
    }
}
