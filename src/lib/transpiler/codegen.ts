import type { CrateDependency, RustFnIR, RustModuleIR, RustStructIR, TranspileDiagnostic } from "./ast";

export interface TranspileResult {
  rustCode: string;
  diagnostics: TranspileDiagnostic[];
  requiredCrates: CrateDependency[];
  ir: RustModuleIR;
}

function renderMethod(fn: RustFnIR): string {
  const vis = fn.isPub ? "pub " : "";
  const asyncKw = fn.isAsync ? "async " : "";
  const selfParam =
    fn.receiver === "mut_ref"
      ? "&mut self"
      : fn.receiver === "ref"
      ? "&self"
      : "";
  const userParams = fn.params.map((p) => `${p.name}: ${p.rustType}`);
  const allParams = [selfParam, ...userParams].filter(Boolean).join(", ");

  const effectiveRet = fn.throwsError
    ? `Result<${fn.returnType}, String>`
    : fn.returnType;
  const retClause = effectiveRet === "()" ? "" : ` -> ${effectiveRet}`;

  const lines: string[] = [];
  if (fn.allowDeadCode) {
    lines.push("    #[allow(dead_code)]");
  }
  lines.push(`    ${vis}${asyncKw}fn ${fn.name}(${allParams})${retClause} {`);
  if (fn.bodyLines.length === 0) {
    lines.push(fn.throwsError ? "        Ok(())" : "");
  } else {
    lines.push(...fn.bodyLines);
  }
  lines.push("    }");
  return lines.filter((l) => l !== "").join("\n");
}

function renderStructAndImpl(st: RustStructIR): string {
  const vis = st.isPub ? "pub " : "";
  const hasExplicitDefaults = st.fields.some((f) => f.hasExplicitInit);
  const hasNonSerializableField = st.fields.some((f) => f.rustType.includes("std::thread::"));

  // Only derive Default if every field has a standard zero/None default
  const derives = ["Debug", "Clone"];
  if (!hasNonSerializableField) {
    derives.push("Serialize", "Deserialize");
  }
  if (!st.hasExplicitConstructor && !hasExplicitDefaults && !hasNonSerializableField) {
    derives.push("Default");
  }

  const out: string[] = [];
  out.push(`#[derive(${derives.join(", ")})]`);
  out.push(`${vis}struct ${st.name} {`);
  for (const f of st.fields) {
    const fVis = f.isPub ? "pub " : "";
    out.push(`    ${fVis}${f.name}: ${f.rustType},`);
  }
  out.push("}", "");

  out.push(`impl ${st.name} {`);

  // Emit default new() only if there is no explicit Java constructor!
  if (!st.hasExplicitConstructor) {
    out.push("    pub fn new() -> Self {");
    if (!hasExplicitDefaults && !hasNonSerializableField) {
      out.push("        Self::default()");
    } else {
      out.push("        Self {");
      for (const f of st.fields) {
        out.push(`            ${f.name}: ${f.defaultExpr},`);
      }
      out.push("        }");
    }
    out.push("    }");
  }

  for (const m of st.methods) {
    out.push("");
    out.push(renderMethod(m));
  }

  out.push("}");

  if (!st.hasExplicitConstructor && hasExplicitDefaults && !hasNonSerializableField) {
    out.push(
      "",
      `impl Default for ${st.name} {`,
      "    fn default() -> Self {",
      "        Self::new()",
      "    }",
      "}"
    );
  }

  if (st.hasRestAnnotations) {
    out.push(
      "",
      "pub struct AppState {",
      `    pub service: RwLock<${st.name}>,`,
      "}",
      "",
      "impl AppState {",
      "    pub fn new() -> Self {",
      `        Self { service: RwLock::new(${st.name}::new()) }`,
      "    }",
      "}"
    );

    const routes: string[] = [];
    for (const m of st.methods) {
      if (!m.httpRoute) continue;
      const handlerName = `handle_${m.name}`;
      const callArgs = m.params
        .map((p) => (p.isBorrowedStr ? '""' : p.rustType === "String" ? "String::new()" : "Default::default()"))
        .join(", ");
      const lockLine =
        m.receiver === "mut_ref"
          ? `    let mut service = state.service.write().await;\n    let result = service.${m.name}(${callArgs});`
          : `    let service = state.service.read().await;\n    let result = service.${m.name}(${callArgs});`;
      const jsonExpr = m.throwsError ? "result.unwrap_or_default()" : "result";

      out.push(
        "",
        `pub async fn ${handlerName}(State(state): State<Arc<AppState>>) -> impl IntoResponse {`,
        lockLine,
        `    Json(${jsonExpr})`,
        "}"
      );
      routes.push(`        .route("${m.httpRoute.path}", ${m.httpRoute.httpMethod}(${handlerName}))`);
    }

    out.push(
      "",
      "pub fn create_router(state: Arc<AppState>) -> Router {",
      "    Router::new()",
      '        .route("/health", get(|| async { "OK" }))',
      ...routes,
      "        .with_state(state)",
      "}"
    );
  }

  return out.join("\n");
}

export function generateRustFromIR(ir: RustModuleIR): TranspileResult {
  const lines: string[] = ["// Generated deterministically by ALCHEMI Compiler Pipeline (Lexer -> AST -> Typed IR -> Rust)"];

  if (ir.packageComment) {
    lines.push(`// Source package: ${ir.packageComment}`);
  }
  lines.push(...ir.uses);
  if (ir.localImports.length > 0) {
    lines.push(`// Cross-module dependencies: ${ir.localImports.join(", ")}`);
  }

  for (const st of ir.structs) {
    lines.push("");
    lines.push(renderStructAndImpl(st));
  }

  return {
    rustCode: lines.join("\n"),
    diagnostics: ir.diagnostics,
    requiredCrates: ir.requiredCrates,
    ir,
  };
}
