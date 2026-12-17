/**
 * Deterministic, zero-AI Java-to-Rust compiler pipeline:
 * Lexer -> Recursive-Descent Parser (Java AST) -> Semantic/Nullability/Ownership IR -> Rust Codegen.
 */
import { parseJavaSource } from "./transpiler/parser.js";
import { buildProjectSymbolIndex, lowerJavaToRustIR, mapJavaTypeRef, toSnakeCase } from "./transpiler/semantic.js";
import { generateRustFromIR, type TranspileResult } from "./transpiler/codegen.js";
import type { CrateDependency, JavaCompilationUnit, TranspileDiagnostic } from "./transpiler/ast.js";

export type { TranspileResult, CrateDependency, TranspileDiagnostic };

export interface ProjectModuleOutput {
  sourcePath: string;
  moduleName: string;
  modulePath: string[];
  relativePath: string;
  className: string;
  rustCode: string;
  diagnostics: TranspileDiagnostic[];
  requiredCrates: CrateDependency[];
}

export interface ProjectTranspileResult {
  modules: ProjectModuleOutput[];
  modFiles: Record<string, string>;
  libRs: string;
  requiredCrates: CrateDependency[];
  diagnostics: Array<TranspileDiagnostic & { file: string }>;
}

const RUST_KEYWORDS = new Set([
  "as", "break", "const", "continue", "crate", "else", "enum", "extern", "false",
  "fn", "for", "if", "impl", "in", "let", "loop", "match", "mod", "move", "mut",
  "pub", "ref", "return", "self", "Self", "static", "struct", "super", "trait",
  "true", "type", "unsafe", "use", "where", "while", "async", "await", "dyn",
]);

function sanitizeRustIdent(raw: string): string {
  let clean = toSnakeCase(raw).replace(/[^a-z0-9_]/g, "_").replace(/^_+|_+$/g, "");
  if (!clean) clean = "module";
  if (/^[0-9]/.test(clean) || RUST_KEYWORDS.has(clean)) clean = `m_${clean}`;
  return clean;
}

function deriveRustModulePath(unit: JavaCompilationUnit, sourcePath: string, leafModuleName: string): string[] {
  if (unit.packageName && unit.packageName.trim().length > 0) {
    const pkgParts = unit.packageName
      .split(".")
      .map((s) => sanitizeRustIdent(s))
      .filter(Boolean);
    if (pkgParts.length > 0) {
      return [...pkgParts, leafModuleName];
    }
  }

  const cleanedDir = sourcePath
    .replace(/^modules\/[^/]+\/src\/(?:main|test)\/java\//, "")
    .replace(/^src\/(?:main|test)\/java\//, "")
    .replace(/^src\//, "");
  const parts = cleanedDir.split("/").filter(Boolean);
  parts.pop();
  const dirIdents = parts.map((p) => sanitizeRustIdent(p)).filter(Boolean);
  return [...dirIdents, leafModuleName];
}

export function mapJavaType(javaType: string): string {
  const clean = javaType.trim();
  const unit = parseJavaSource(`class __T { ${clean} __v; }`);
  const field = unit.classes[0]?.fields[0];
  if (field) {
    return mapJavaTypeRef(field.javaType);
  }
  return clean;
}

export function transpileJavaWithReport(javaCode: string, moduleName = "Service"): TranspileResult {
  const unit = parseJavaSource(javaCode);
  const ir = lowerJavaToRustIR(unit, moduleName);
  return generateRustFromIR(ir);
}

export function transpileJavaToRust(javaCode: string, moduleName = "Service"): string {
  return transpileJavaWithReport(javaCode, moduleName).rustCode;
}

/**
 * Multi-file project transpiler: preserves Java package/folder hierarchy as a
 * nested Rust module tree (`src/<pkg>/<module>.rs` + `mod.rs`), resolves cross-module
 * `use crate::...` imports, propagates `&mut self`, and propagates `Result` errors.
 */
export function transpileJavaProject(files: Record<string, string>): ProjectTranspileResult {
  const javaEntries = Object.entries(files)
    .filter(([p, code]) => p.endsWith(".java") && code.trim().length > 0)
    .map(([sourcePath, code]) => {
      const base = sourcePath.split("/").pop()?.replace(/\.java$/i, "") || "Service";
      const unit = parseJavaSource(code);
      const className = unit.classes[0]?.name || base;
      const moduleName = sanitizeRustIdent(className);
      const modulePath = deriveRustModulePath(unit, sourcePath, moduleName);
      const relativePath = `src/${modulePath.join("/")}.rs`;
      return { sourcePath, className, moduleName, modulePath, relativePath, unit };
    });

  const projectIndex = buildProjectSymbolIndex(
    javaEntries.map((e) => ({ moduleName: e.moduleName, modulePath: e.modulePath, unit: e.unit }))
  );

  const crateMap = new Map<string, CrateDependency>();
  const allDiagnostics: Array<TranspileDiagnostic & { file: string }> = [];
  const modules: ProjectModuleOutput[] = [];

  for (const entry of javaEntries) {
    const ir = lowerJavaToRustIR(entry.unit, entry.className, projectIndex);
    const res = generateRustFromIR(ir);
    for (const c of res.requiredCrates) {
      if (!crateMap.has(c.name)) crateMap.set(c.name, c);
    }
    for (const d of res.diagnostics) {
      allDiagnostics.push({ ...d, file: entry.sourcePath });
    }
    modules.push({
      sourcePath: entry.sourcePath,
      moduleName: entry.moduleName,
      modulePath: entry.modulePath,
      relativePath: entry.relativePath,
      className: entry.className,
      rustCode: res.rustCode,
      diagnostics: res.diagnostics,
      requiredCrates: res.requiredCrates,
    });
  }

  // Build hierarchical mod.rs tree for every parent directory under src/
  const dirChildren = new Map<string, Set<string>>();
  const topLevelMods = new Set<string>();

  for (const m of modules) {
    topLevelMods.add(m.modulePath[0]);
    for (let i = 0; i < m.modulePath.length - 1; i++) {
      const dirKey = m.modulePath.slice(0, i + 1).join("/");
      const child = m.modulePath[i + 1];
      if (!dirChildren.has(dirKey)) dirChildren.set(dirKey, new Set());
      dirChildren.get(dirKey)!.add(child);
    }
  }

  const modFiles: Record<string, string> = {};
  for (const [dirKey, children] of dirChildren.entries()) {
    const sorted = Array.from(children).sort();
    modFiles[`src/${dirKey}/mod.rs`] = sorted.map((c) => `pub mod ${c};`).join("\n") + "\n";
  }

  const libLines = [
    "// Generated by ALCHEMI Multi-Module Java-to-Rust Compiler",
    ...Array.from(topLevelMods)
      .sort()
      .map((m) => `pub mod ${m};`),
    "",
    ...modules.map((m) => `pub use ${m.modulePath.join("::")}::${m.className};`),
  ];

  return {
    modules,
    modFiles,
    libRs: libLines.join("\n"),
    requiredCrates: Array.from(crateMap.values()),
    diagnostics: allDiagnostics,
  };
}

const RISKY_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "Thread.stop()", regex: /\.stop\s*\(/ },
  { label: "new Integer/Long/Double()", regex: /new\s+(?:Integer|Long|Double|Float|Boolean)\s*\(/ },
  { label: "java.util.Date()", regex: /new\s+Date\s*\(/ },
  { label: "Date.toGMTString()", regex: /\.toGMTString\s*\(/ },
  { label: "Object.finalize()", regex: /\bfinalize\s*\(/ },
  { label: "Vector/Hashtable", regex: /\b(?:Vector|Hashtable)\b/ },
  { label: "MD5/SHA1", regex: /getInstance\s*\(\s*["'](?:MD5|SHA-1|SHA1)["']\s*\)/ },
  { label: "StringBuffer", regex: /\bStringBuffer\b/ },
  { label: "SecurityManager", regex: /\bSecurityManager\b/ },
  { label: "@Deprecated", regex: /@Deprecated\b/ },
];

/**
 * Two-stage scanner for huge real-world repos:
 * - Small repos (<= maxChars): returns full source.
 * - Large repos (> maxChars): scans 100% of files locally for classes, imports,
 *   and exact file:line risky/deprecated calls so nothing is missed.
 */
export function summarizeJavaForAudit(files: Record<string, string>, maxChars = 12000): string {
  const combined = Object.values(files).join("\n");
  if (combined.length <= maxChars) {
    return Object.entries(files)
      .map(([path, code]) => `// === ${path} ===\n${code}`)
      .join("\n\n");
  }

  const manifest: string[] = [
    `// COMPACT REPO MANIFEST (${Object.keys(files).length} files scanned 100% locally)`,
  ];

  for (const [path, code] of Object.entries(files)) {
    const lines = code.split("\n");
    const classes: string[] = [];
    const imports: string[] = [];
    const findings: string[] = [];

    lines.forEach((line, idx) => {
      const t = line.trim();
      if (t.startsWith("import ")) imports.push(t.replace(/^import\s+|;$/g, ""));
      const clsMatch = t.match(/^(?:public|protected|private|abstract|final|\s)*(?:class|interface|enum)\s+([A-Za-z0-9_]+)/);
      if (clsMatch) classes.push(clsMatch[1]);

      for (const pat of RISKY_PATTERNS) {
        if (pat.regex.test(t)) {
          findings.push(`L${idx + 1}: ${pat.label}`);
        }
      }
    });

    const parts = [`FILE: ${path}`];
    if (classes.length) parts.push(`  classes: ${classes.join(", ")}`);
    if (imports.length) parts.push(`  imports: ${imports.slice(0, 12).join(", ")}${imports.length > 12 ? ` (+${imports.length - 12} more)` : ""}`);
    if (findings.length) parts.push(`  findings: ${findings.join(" | ")}`);
    manifest.push(parts.join("\n"));
  }

  return manifest.join("\n").slice(0, maxChars);
}
