// Generated deterministically by ALCHEMI Compiler Pipeline (Lexer -> AST -> Typed IR -> Rust)
// Source package: com.corp.fintech.billing.tax
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaxCalculator {
    rate: f64,
}

impl TaxCalculator {
    pub fn new() -> Self {
        Self {
            rate: 0.18,
        }
    }

    pub fn compute_rounded_cents(&self, amount: f64) -> i32 {
        (amount * self.rate * 100.0).round() as i32
    }
}

impl Default for TaxCalculator {
    fn default() -> Self {
        Self::new()
    }
}
