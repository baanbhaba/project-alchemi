import { describe, it, expect } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { transpileJavaWithReport, transpileJavaToRust, transpileJavaProject } from "../lib/deterministicTranspiler";
import { generateDetailedMermaidDiagrams, detectJavaStack } from "../lib/analysis";
import { detectFramework } from "../api/orchestrator";
import { buildCargoTomlContent } from "../utils/exportRustCode";
import { validateRustSyntaxAndCompilation } from "../lib/verification";

const execFileAsync = promisify(execFile);

const LEGACY_CIPHER_JAVA = `
package com.corp.fintech.common.crypto;

import java.security.MessageDigest;

public class LegacyCipher {
    private String algorithm = "MD5";

    public String digest(String input) throws Exception {
        MessageDigest md = MessageDigest.getInstance(algorithm);
        byte[] bytes = md.digest(input.getBytes("UTF-8"));
        StringBuffer sb = new StringBuffer();
        for (byte b : bytes) {
            sb.append(String.format("%02x", b));
        }
        return sb.toString();
    }
}
`;

const ACCOUNT_ENTITY_JAVA = `
package com.corp.fintech.domain.account;

public class AccountEntity {
    private String accountId;
    private double balance;
    private boolean frozen;

    public String getAccountId() { return accountId; }
    public double getBalance() { return balance; }
    public boolean isFrozen() { return frozen; }
}
`;

const TRANSACTION_JAVA = `
public class Transaction {
    private String reference;
    private double amount;

    public Transaction(String reference, double amount) {
        this.reference = reference;
        this.amount = amount;
    }

    public boolean isValid() {
        return reference != null && amount > 0;
    }

    public String describe() {
        return "Transaction: " + reference;
    }
}
`;

describe("ALCHEMI Compiler Pipeline (Lexer -> AST -> Typed IR -> Codegen)", () => {
  it("LegacyCipher: uses md5 crate, preserves private field, &self receiver, &str param, never DefaultHasher", () => {
    const res = transpileJavaWithReport(LEGACY_CIPHER_JAVA, "LegacyCipher");

    expect(res.diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);
    expect(res.rustCode).not.toContain("DefaultHasher");
    expect(res.rustCode).toContain("md5::{Digest, Md5}");
    expect(res.rustCode).not.toContain("pub algorithm:");
    expect(res.rustCode).toContain("algorithm: String,");
    expect(res.rustCode).toContain("pub fn digest(&self, input: &str) -> Result<String, String>");
    expect(res.rustCode).toContain("Unsupported digest algorithm");
    expect(res.requiredCrates.some((c) => c.name === "md-5")).toBe(true);

    const cargoToml = buildCargoTomlContent("legacy_cipher", res.requiredCrates, res.rustCode);
    expect(cargoToml).toContain('md-5 = "0.10"');
  });

  it("AccountEntity: preserves private fields, nullable Option<String>, and borrowed Option<&str> getter", () => {
    const res = transpileJavaWithReport(ACCOUNT_ENTITY_JAVA, "AccountEntity");

    expect(res.diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);
    expect(res.rustCode).toContain("account_id: Option<String>,");
    expect(res.rustCode).not.toContain("pub account_id:");
    expect(res.rustCode).toContain("pub fn get_account_id(&self) -> Option<&str>");
    expect(res.rustCode).toContain("self.account_id.as_deref()");
    expect(res.rustCode).toContain("pub fn get_balance(&self) -> f64");
    expect(res.rustCode).toContain("pub fn is_frozen(&self) -> bool");
  });

  it("Transaction: preserves constructor, null check (.is_some()), float literal coercion (> 0.0), and format", () => {
    const res = transpileJavaWithReport(TRANSACTION_JAVA, "Transaction");

    expect(res.diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);
    expect(res.rustCode).toContain("pub fn new(reference: Option<String>, amount: f64) -> Self");
    expect(res.rustCode).not.toContain("true /*");
    expect(res.rustCode).toContain("self.reference.is_some() && self.amount > 0.0");
    expect(res.rustCode).toContain('format!("Transaction: {}", self.reference.as_deref().unwrap_or("null"))');
  });

  it("Unsupported stdlib API: emits explicit error diagnostic instead of fabricating behavior", () => {
    const unsupportedJava = `
      public class ReflectionLoader {
        public void load(String name) throws Exception {
          Class.forName(name);
        }
      }
    `;
    const res = transpileJavaWithReport(unsupportedJava, "ReflectionLoader");
    expect(res.diagnostics.some((d) => d.severity === "error" && d.code === "UNSUPPORTED_STDLIB_API")).toBe(true);
    expect(res.rustCode).toContain('compile_error!("Unsupported Java API: Class.forName")');

    const validation = validateRustSyntaxAndCompilation(res.rustCode);
    expect(validation.status).toBe("failed");
    expect(validation.issues.some((i) => i.category === "unsupported_java_api")).toBe(true);
  });

  it("Live cargo test: generated LegacyCipher, AccountEntity, and Transaction compile and match Java runtime semantics", async () => {
    const cipherRs = transpileJavaToRust(LEGACY_CIPHER_JAVA, "LegacyCipher");
    const accountRs = transpileJavaToRust(ACCOUNT_ENTITY_JAVA, "AccountEntity");
    const txRs = transpileJavaToRust(TRANSACTION_JAVA, "Transaction");

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "alchemi-transpiler-test-"));
    try {
      await fs.mkdir(path.join(tmpDir, "src"), { recursive: true });
      await fs.writeFile(
        path.join(tmpDir, "Cargo.toml"),
        `[package]
name = "alchemi_correctness"
version = "0.1.0"
edition = "2021"

[dependencies]
serde = { version = "1.0", features = ["derive"] }
serde_json = "1.0"
md-5 = "0.10"
`
      );

      await fs.writeFile(path.join(tmpDir, "src", "cipher.rs"), cipherRs);
      await fs.writeFile(path.join(tmpDir, "src", "account.rs"), accountRs);
      await fs.writeFile(path.join(tmpDir, "src", "transaction.rs"), txRs);
      await fs.writeFile(
        path.join(tmpDir, "src", "lib.rs"),
        `pub mod cipher;
pub mod account;
pub mod transaction;

#[cfg(test)]
mod tests {
    use super::cipher::LegacyCipher;
    use super::account::AccountEntity;
    use super::transaction::Transaction;

    #[test]
    fn test_legacy_cipher_md5_matches_java() {
        let c = LegacyCipher::new();
        // Java MessageDigest("MD5").digest("hello".getBytes("UTF-8")) == 5d41402abc4b2a76b9719d911017c592
        assert_eq!(c.digest("hello").unwrap(), "5d41402abc4b2a76b9719d911017c592");
    }

    #[test]
    fn test_account_entity_defaults_and_borrowed_getters() {
        let a = AccountEntity::new();
        assert_eq!(a.get_account_id(), None);
        assert_eq!(a.get_balance(), 0.0);
        assert!(!a.is_frozen());
    }

    #[test]
    fn test_transaction_nullability_and_bounds() {
        let invalid_null = Transaction::new(None, 100.0);
        assert!(!invalid_null.is_valid());
        assert_eq!(invalid_null.describe(), "Transaction: null");

        let invalid_amount = Transaction::new(Some("REF-1".to_string()), 0.0);
        assert!(!invalid_amount.is_valid());

        let valid = Transaction::new(Some("REF-1".to_string()), 42.5);
        assert!(valid.is_valid());
        assert_eq!(valid.describe(), "Transaction: REF-1");
    }
}
`
      );

      const { stdout, stderr } = await execFileAsync("cargo", ["test"], {
        cwd: tmpDir,
        timeout: 60000,
      });
      const combined = `${stdout}\n${stderr}`;
      expect(combined).toContain("test tests::test_legacy_cipher_md5_matches_java ... ok");
      expect(combined).toContain("test tests::test_account_entity_defaults_and_borrowed_getters ... ok");
      expect(combined).toContain("test tests::test_transaction_nullability_and_bounds ... ok");
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }, 60000);

  it("Multi-module transpileJavaProject compiles cross-file repos (HashMap, Date, Thread, super.finalize, transitive mutability)", async () => {
    const repoFiles: Record<string, string> = {
      "com/corp/SyncRegistry.java": `
        package com.corp;
        import java.util.Hashtable;
        import java.util.Vector;
        public class SyncRegistry {
          private Vector<String> keys = new Vector<>();
          private Hashtable<String, Object> store = new Hashtable<>();
          public void register(String key, Object val) {
            keys.add(key);
            store.put(key, val);
          }
          public Object lookup(String key) {
            return store.get(key);
          }
        }
      `,
      "com/corp/TokenStore.java": `
        package com.corp;
        public class TokenStore {
          private SyncRegistry registry = new SyncRegistry();
          public void saveToken(String userId, String token) {
            registry.register(userId, token);
          }
          public Object getToken(String userId) {
            return registry.lookup(userId);
          }
        }
      `,
      "com/corp/AuthService.java": `
        package com.corp;
        import java.util.Date;
        public class AuthService {
          private TokenStore tokenStore = new TokenStore();
          public boolean login(String userId, String token, Thread worker) {
            Date now = new Date(2026 - 1900, 0, 1);
            String stamped = token + ":" + now.toGMTString();
            tokenStore.saveToken(userId, stamped);
            worker.stop();
            return stamped.length() > 0;
          }
          @Override
          protected void finalize() throws Throwable {
            super.finalize();
          }
        }
      `,
    };

    const res = transpileJavaProject(repoFiles);
    expect(res.diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);
    expect(res.modules).toHaveLength(3);

    const authMod = res.modules.find((m) => m.className === "AuthService")!;
    expect(authMod.relativePath).toBe("src/com/corp/auth_service.rs");
    expect(authMod.rustCode).toContain("use crate::com::corp::token_store::TokenStore;");
    expect(authMod.rustCode).toContain("pub fn login(&mut self,");
    expect(authMod.rustCode).not.toContain("super.finalize()");
    expect(res.modFiles["src/com/mod.rs"]).toContain("pub mod corp;");
    expect(res.modFiles["src/com/corp/mod.rs"]).toContain("pub mod auth_service;");

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "alchemi-multimod-test-"));
    try {
      await fs.mkdir(path.join(tmpDir, "src"), { recursive: true });
      await fs.writeFile(
        path.join(tmpDir, "Cargo.toml"),
        buildCargoTomlContent("alchemi_multimod", res.requiredCrates, res.modules.map((m) => m.rustCode).join("\n"))
      );
      await fs.writeFile(
        path.join(tmpDir, "src", "lib.rs"),
        `${res.libRs}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_cross_module_auth_and_registry() {
        let mut auth = AuthService::new();
        let ok = auth.login("u1", "tok-123", std::thread::current());
        assert!(ok);
    }
}
`
      );
      for (const [modPath, modContent] of Object.entries(res.modFiles)) {
        const targetModPath = path.join(tmpDir, modPath);
        await fs.mkdir(path.dirname(targetModPath), { recursive: true });
        await fs.writeFile(targetModPath, modContent);
      }
      for (const m of res.modules) {
        const targetFilePath = path.join(tmpDir, m.relativePath);
        await fs.mkdir(path.dirname(targetFilePath), { recursive: true });
        await fs.writeFile(targetFilePath, m.rustCode);
      }

      const { stdout, stderr } = await execFileAsync("cargo", ["test"], {
        cwd: tmpDir,
        timeout: 60000,
      });
      expect(stderr).not.toContain("warning: method `finalize` is never used");
      expect(`${stdout}\n${stderr}`).toContain("test tests::test_cross_module_auth_and_registry ... ok");
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }, 60000);

  it("unwraps redundant outer parentheses on return casts and generates distinct AST-driven Mermaid diagrams per codebase", () => {
    const taxRepo = {
      "com/corp/fintech/billing/tax/TaxCalculator.java": `
        package com.corp.fintech.billing.tax;
        public class TaxCalculator {
          private double rate = 0.18;
          public int computeCents(double amount) {
            return (int) Math.round(amount * rate * 100.0);
          }
        }
      `,
      "com/corp/fintech/billing/InvoiceService.java": `
        package com.corp.fintech.billing;
        import com.corp.fintech.billing.tax.TaxCalculator;
        public class InvoiceService {
          private TaxCalculator calc = new TaxCalculator();
          public int bill(double amount) {
            return calc.computeCents(amount);
          }
        }
      `,
    };

    const restRepo = {
      "com/acme/orders/OrderController.java": `
        package com.acme.orders;
        @RestController
        public class OrderController {
          @GetMapping("/api/v1/orders")
          public String listOrders() {
            return "ok";
          }
        }
      `,
    };

    const transpiledTax = transpileJavaToRust(taxRepo["com/corp/fintech/billing/tax/TaxCalculator.java"], "TaxCalculator");
    expect(transpiledTax).not.toContain("((amount * self.rate * 100.0).round() as i32)");
    expect(transpiledTax).toContain("(amount * self.rate * 100.0).round() as i32");

    const taxDiagrams = generateDetailedMermaidDiagrams(taxRepo, "Enterprise Billing");
    const restDiagrams = generateDetailedMermaidDiagrams(restRepo, "Order API");

    expect(taxDiagrams).toHaveLength(3);
    expect(restDiagrams).toHaveLength(3);

    expect(taxDiagrams[0].content).not.toBe(restDiagrams[0].content);
    expect(taxDiagrams[1].content).not.toBe(restDiagrams[1].content);
    expect(taxDiagrams[2].content).not.toBe(restDiagrams[2].content);

    expect(taxDiagrams[0].content).toContain("com.corp.fintech.billing.tax");
    expect(taxDiagrams[0].content).toContain("TaxCalculator");
    expect(taxDiagrams[0].content).toContain("InvoiceService");
    expect(taxDiagrams[1].content).toContain("InvoiceService *-- TaxCalculator");

    expect(restDiagrams[0].content).toContain("Axum Router");
    expect(restDiagrams[0].content).toContain("/api/v1/orders");
    expect(restDiagrams[0].content).toContain("OrderController");

    // Verify AccountEntity does not trigger false JPA/Hibernate stack detection
    const plainStack = detectJavaStack(taxRepo["com/corp/fintech/billing/tax/TaxCalculator.java"] + "\npublic class AccountEntity {}");
    expect(plainStack.some((s) => s.technology.includes("JPA"))).toBe(false);

    // Verify detectFramework only targets Axum for web/servlet services
    expect(detectFramework(taxRepo["com/corp/fintech/billing/tax/TaxCalculator.java"]).target).not.toContain("Axum");
    expect(detectFramework(restRepo["com/acme/orders/OrderController.java"]).target).toContain("Axum");
  });
});
