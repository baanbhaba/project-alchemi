// Generated deterministically by ALCHEMI Compiler Pipeline (Lexer -> AST -> Typed IR -> Rust)
// Source package: com.corp.fintech.common.crypto
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LegacyCipher {
    algorithm: String,
}

impl LegacyCipher {
    pub fn new() -> Self {
        Self {
            algorithm: "MD5".to_string(),
        }
    }

    pub fn digest(&self, input: &str) -> Result<String, String> {
        let bytes: Vec<u8> = match self.algorithm.as_str() {
            "MD5" | "md5" => {
                use md5::{Digest, Md5};
                let mut hasher = Md5::new();
                hasher.update(input.as_bytes());
                hasher.finalize().to_vec()
            }
            other => return Err(format!("Unsupported digest algorithm: {}", other)),
        };
        let mut sb: String = String::new();
        for b in &bytes {
            sb.push_str(&format!("{:02x}", b));
        }
        Ok(sb)
    }
}

impl Default for LegacyCipher {
    fn default() -> Self {
        Self::new()
    }
}
