// Generated deterministically by ALCHEMI Compiler Pipeline (Lexer -> AST -> Typed IR -> Rust)
// Source package: com.corp.fintech.settlement.jobs
use serde::{Deserialize, Serialize};
use crate::com::corp::fintech::billing::invoice::invoice_service::InvoiceService;
use crate::com::corp::fintech::domain::ledger::ledger_repository::LedgerRepository;
// Cross-module dependencies: InvoiceService, LedgerRepository

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BatchSettlementJob {
    invoice_service: InvoiceService,
    ledger_repository: LedgerRepository,
}

impl BatchSettlementJob {
    pub fn new() -> Self {
        Self {
            invoice_service: InvoiceService::new(),
            ledger_repository: LedgerRepository::new(),
        }
    }

    pub fn abort_worker(&self, worker: std::thread::Thread) {
        // Thread.stop() removed in modern JDKs; cooperative shutdown hook needed
        let _ = &worker;
    }

    pub fn run_batch(&self, account_id: &str, amount: f64) -> String {
        format!("{}:{}", self.invoice_service.issue_invoice(account_id, amount), self.ledger_repository.get_total(account_id).unwrap_or(0.0))
    }
}

impl Default for BatchSettlementJob {
    fn default() -> Self {
        Self::new()
    }
}
