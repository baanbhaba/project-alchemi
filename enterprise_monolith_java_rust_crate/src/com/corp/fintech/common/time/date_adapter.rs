// Generated deterministically by ALCHEMI Compiler Pipeline (Lexer -> AST -> Typed IR -> Rust)
// Source package: com.corp.fintech.common.time
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DateAdapter {
}

impl DateAdapter {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn to_legacy_gmt(&self, year: i32, month: i32, day: i32) -> String {
        let d: String = format!("{:04}-{:02}-{:02} 00:00:00 GMT", (year - 1900) + 1900, (month) + 1, day);
        d
    }
}
