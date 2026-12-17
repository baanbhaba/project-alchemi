import type { VerificationIssue, VerificationResult } from "../../types/contracts";
import type { JavaExpr, JavaMethodDecl, JavaStmt } from "../transpiler/ast";
import { parseJavaSource } from "../transpiler/parser";

interface ExtractedMethod {
  name: string;
  signature: string;
  body: string;
  hasCollectionMutation: boolean;
  hasLoop: boolean;
  hasConditionals: boolean;
  hasExceptions: boolean;
  hasReturn: boolean;
  collectionMutationTarget?: string;
}

const COLLECTION_MUTATION_METHODS = new Set([
  "add",
  "put",
  "push",
  "set",
  "remove",
  "clear",
  "addAll",
]);

function extractTargetName(expr: JavaExpr): string | undefined {
  if (expr.kind === "ident") return expr.name;
  if (expr.kind === "member") return expr.property;
  return undefined;
}

function inspectJavaExpr(
  expr: JavaExpr | undefined,
  flags: {
    hasCollectionMutation: boolean;
    hasLoop: boolean;
    hasConditionals: boolean;
    collectionMutationTarget?: string;
  }
) {
  if (!expr) return;
  switch (expr.kind) {
    case "call": {
      if (expr.callee.kind === "member") {
        const prop = expr.callee.property;
        if (COLLECTION_MUTATION_METHODS.has(prop)) {
          flags.hasCollectionMutation = true;
          if (!flags.collectionMutationTarget) {
            flags.collectionMutationTarget = extractTargetName(expr.callee.object);
          }
        }
        if (prop === "forEach" || prop === "stream") {
          flags.hasLoop = true;
        }
      }
      inspectJavaExpr(expr.callee, flags);
      expr.args.forEach((arg) => inspectJavaExpr(arg, flags));
      break;
    }
    case "member":
      inspectJavaExpr(expr.object, flags);
      break;
    case "index":
      inspectJavaExpr(expr.object, flags);
      inspectJavaExpr(expr.index, flags);
      break;
    case "new":
      expr.args.forEach((arg) => inspectJavaExpr(arg, flags));
      inspectJavaExpr(expr.arraySize, flags);
      break;
    case "cast":
    case "unary":
      inspectJavaExpr(expr.kind === "cast" ? expr.expr : expr.operand, flags);
      break;
    case "binary":
    case "assign":
      inspectJavaExpr(expr.kind === "binary" ? expr.left : expr.target, flags);
      inspectJavaExpr(expr.kind === "binary" ? expr.right : expr.value, flags);
      break;
    case "ternary":
      flags.hasConditionals = true;
      inspectJavaExpr(expr.condition, flags);
      inspectJavaExpr(expr.thenExpr, flags);
      inspectJavaExpr(expr.elseExpr, flags);
      break;
  }
}

function inspectJavaStmts(
  stmts: JavaStmt[],
  flags: {
    hasCollectionMutation: boolean;
    hasLoop: boolean;
    hasConditionals: boolean;
    hasExceptions: boolean;
    hasReturn: boolean;
    collectionMutationTarget?: string;
  }
) {
  for (const stmt of stmts) {
    switch (stmt.kind) {
      case "block":
        inspectJavaStmts(stmt.statements, flags);
        break;
      case "var_decl":
        inspectJavaExpr(stmt.initializer, flags);
        break;
      case "return":
        if (stmt.value) {
          flags.hasReturn = true;
          inspectJavaExpr(stmt.value, flags);
        }
        break;
      case "if":
        flags.hasConditionals = true;
        inspectJavaExpr(stmt.condition, flags);
        inspectJavaStmts([stmt.thenBranch], flags);
        if (stmt.elseBranch) inspectJavaStmts([stmt.elseBranch], flags);
        break;
      case "for_each":
        flags.hasLoop = true;
        inspectJavaExpr(stmt.iterable, flags);
        inspectJavaStmts([stmt.body], flags);
        break;
      case "for_range":
        flags.hasLoop = true;
        if (stmt.init) inspectJavaStmts([stmt.init], flags);
        inspectJavaExpr(stmt.condition, flags);
        inspectJavaExpr(stmt.update, flags);
        inspectJavaStmts([stmt.body], flags);
        break;
      case "while":
        flags.hasLoop = true;
        inspectJavaExpr(stmt.condition, flags);
        inspectJavaStmts([stmt.body], flags);
        break;
      case "try":
        flags.hasExceptions = true;
        inspectJavaStmts([stmt.tryBlock], flags);
        for (const c of stmt.catches) {
          inspectJavaStmts([c.body], flags);
        }
        if (stmt.finallyBlock) inspectJavaStmts([stmt.finallyBlock], flags);
        break;
      case "throw":
        flags.hasExceptions = true;
        inspectJavaExpr(stmt.expr, flags);
        break;
      case "expr":
        inspectJavaExpr(stmt.expr, flags);
        break;
    }
  }
}

function astMethodToExtracted(method: JavaMethodDecl): ExtractedMethod {
  const flags = {
    hasCollectionMutation: false,
    hasLoop: false,
    hasConditionals: false,
    hasExceptions: method.throwsTypes.length > 0,
    hasReturn: false,
    collectionMutationTarget: undefined as string | undefined,
  };
  inspectJavaStmts(method.body, flags);

  return {
    name: method.name,
    signature: `${method.visibility} ${method.returnType.raw} ${method.name}(${method.params
      .map((p) => `${p.javaType.raw} ${p.name}`)
      .join(", ")})`,
    body: "",
    hasCollectionMutation: flags.hasCollectionMutation,
    hasLoop: flags.hasLoop,
    hasConditionals: flags.hasConditionals,
    hasExceptions: flags.hasExceptions,
    hasReturn: flags.hasReturn,
    collectionMutationTarget: flags.collectionMutationTarget,
  };
}

function extractJavaMethods(javaCode: string): ExtractedMethod[] {
  const unit = parseJavaSource(javaCode);
  const astMethods: ExtractedMethod[] = [];
  for (const cls of unit.classes) {
    for (const method of cls.methods) {
      astMethods.push(astMethodToExtracted(method));
    }
  }
  if (astMethods.length > 0) {
    return astMethods;
  }

  // Fallback for bare method snippets without an enclosing class declaration
  const methods: ExtractedMethod[] = [];
  const methodRegex = /(?:public|protected|private|static|\s)+[\w<>[\]]+\s+(\w+)\s*\(([^)]*)\)\s*(?:throws\s+[\w,\s]+)?\s*\{/g;
  let match: RegExpExecArray | null;

  while ((match = methodRegex.exec(javaCode)) !== null) {
    const name = match[1];
    if (name === "if" || name === "while" || name === "for" || name === "switch" || name === "catch") {
      continue;
    }

    const startIndex = match.index + match[0].length - 1;
    let depth = 0;
    let endIndex = startIndex;
    for (let i = startIndex; i < javaCode.length; i++) {
      if (javaCode[i] === "{") depth++;
      else if (javaCode[i] === "}") {
        depth--;
        if (depth === 0) {
          endIndex = i;
          break;
        }
      }
    }

    const body = javaCode.slice(startIndex + 1, endIndex);
    const hasCollectionMutation =
      /(\w+)\.(?:add|put|push|set|remove|clear|addAll)\s*\(/i.test(body);
    const collMatch = body.match(/(\w+)\.(?:add|put|push|set|remove|clear|addAll)\s*\(/i);
    const hasLoop = /\b(for\s*\(|while\s*\(|\.forEach\(|\.stream\(\))/i.test(body);
    const hasConditionals = /\b(if\s*\(|switch\s*\(|\?\s*[^:]+:)/i.test(body);
    const hasExceptions = /\b(throw\s+new|throws\b|try\s*\{)/i.test(body);
    const hasReturn = /\breturn\b\s+[^;]+;/.test(body);

    methods.push({
      name,
      signature: match[0].trim(),
      body,
      hasCollectionMutation,
      hasLoop,
      hasConditionals,
      hasExceptions,
      hasReturn,
      collectionMutationTarget: collMatch ? collMatch[1] : undefined,
    });
  }

  return methods;
}

function extractRustFunctions(rustCode: string): ExtractedMethod[] {
  const functions: ExtractedMethod[] = [];
  const fnRegex = /(?:pub\s+)?(?:async\s+)?fn\s+([a-z0-9_]+)\s*(?:<[^>]+>)?\s*\(([^)]*)\)\s*(?:->\s*[^{]+)?\s*\{/g;
  let match: RegExpExecArray | null;

  while ((match = fnRegex.exec(rustCode)) !== null) {
    const name = match[1];
    const startIndex = match.index + match[0].length - 1;
    let depth = 0;
    let endIndex = startIndex;
    for (let i = startIndex; i < rustCode.length; i++) {
      if (rustCode[i] === "{") depth++;
      else if (rustCode[i] === "}") {
        depth--;
        if (depth === 0) {
          endIndex = i;
          break;
        }
      }
    }

    const body = rustCode.slice(startIndex + 1, endIndex);
    const hasCollectionMutation = /(\w+)\.(?:push|insert|entry|extend|remove|retain)\s*\(/i.test(body);
    const hasLoop = /\b(for\s+\w+\s+in|while\s+|\.iter\(\)|\.into_iter\(\)|\.map\()/i.test(body);
    const hasConditionals = /\b(if\s+|match\s+)/i.test(body);
    const hasExceptions = /\b(Result<|Err\(|None|\.ok_or\(|\.unwrap_or\()/i.test(body);
    const hasReturn = /\b(return\b|Ok\([^)]+\)|Some\([^)]+\))/.test(body);

    functions.push({
      name,
      signature: match[0].trim(),
      body,
      hasCollectionMutation,
      hasLoop,
      hasConditionals,
      hasExceptions,
      hasReturn,
    });
  }

  return functions;
}

export function validateSemanticEquivalence(
  javaCode: string,
  rustCode: string,
  fileName: string = "src/main.rs"
): VerificationResult {
  const startTime = Date.now();
  const issues: VerificationIssue[] = [];

  const javaMethods = extractJavaMethods(javaCode);
  const rustFunctions = extractRustFunctions(rustCode);

  let methodsPassed = 0;
  let methodsFailed = 0;
  let placeholderCount = 0;

  for (const jm of javaMethods) {
    // Match Java method name to Rust function (e.g., addUser -> add_user, processPayment -> process_payment)
    const normalizedJavaName = jm.name.toLowerCase().replace(/_/g, "");
    const matchingRustFn = rustFunctions.find((rf) => {
      const normalizedRustName = rf.name.toLowerCase().replace(/_/g, "");
      return (
        normalizedRustName === normalizedJavaName ||
        normalizedRustName.includes(normalizedJavaName) ||
        normalizedJavaName.includes(normalizedRustName)
      );
    });

    if (!matchingRustFn) {
      // Check if function was omitted entirely
      issues.push({
        severity: "warning",
        file: fileName,
        category: "omitted_method",
        description: `Java method '${jm.name}' has no matching Rust function equivalent.`,
        recommendation: `Implement Rust equivalent function 'fn ${jm.name.replace(/([A-Z])/g, "_$1").toLowerCase()}'.`,
      });
      methodsFailed++;
      continue;
    }

    // Inspect body for placeholder behavior
    const trimmedRustBody = matchingRustFn.body.trim();
    const isOnlyPrintln =
      /^(?:println!\([^;]+\);\s*)*(?:Ok\(\(\)\)|Ok\(\w+\))?;?$/.test(
        trimmedRustBody.replace(/\/\/.*$/gm, "").trim()
      ) ||
      (trimmedRustBody.includes("println!") &&
        !trimmedRustBody.includes("push") &&
        !trimmedRustBody.includes("insert") &&
        !trimmedRustBody.includes("let ") &&
        !trimmedRustBody.includes("for ") &&
        !trimmedRustBody.includes("match ") &&
        !trimmedRustBody.includes("if "));

    const isUnimplemented =
      trimmedRustBody.includes("unimplemented!()") ||
      trimmedRustBody.includes("todo!()") ||
      trimmedRustBody.includes("panic!(");

    // CRITICAL CHECK: Java has collection mutation, but Rust only has println! or no mutation
    if (jm.hasCollectionMutation && (isOnlyPrintln || isUnimplemented || !matchingRustFn.hasCollectionMutation)) {
      issues.push({
        severity: "critical",
        file: fileName,
        category: "missing_business_logic",
        description: `Original Java method '${jm.name}' modified collection '${jm.collectionMutationTarget || "data"}', but generated Rust only contains a placeholder statement (${isOnlyPrintln ? "println!" : "unimplemented stub"}).`,
        recommendation: `Implement true state mutation using Rust collection APIs (e.g. self.${jm.collectionMutationTarget || "items"}.push(value) or .insert()).`,
      });
      placeholderCount++;
      methodsFailed++;
      continue;
    }

    // Check loops preservation
    if (jm.hasLoop && !matchingRustFn.hasLoop && !trimmedRustBody.includes(".iter()")) {
      issues.push({
        severity: "critical",
        file: fileName,
        category: "missing_loop_logic",
        description: `Java method '${jm.name}' contains loop/iteration logic that was omitted in the Rust implementation.`,
        recommendation: "Translate the iteration into an idiomatic Rust 'for' loop or iterator combinator (.iter().map()).",
      });
      methodsFailed++;
      continue;
    }

    // Check placeholder stub without logic
    if (isOnlyPrintln && (jm.hasConditionals || jm.hasReturn)) {
      issues.push({
        severity: "critical",
        file: fileName,
        category: "placeholder_implementation",
        description: `Method '${jm.name}' logic was replaced with placeholder println! and dummy return.`,
        recommendation: "Translate original algorithm and return computations into Rust.",
      });
      placeholderCount++;
      methodsFailed++;
      continue;
    }

    // Check conditionals
    if (jm.hasConditionals && !matchingRustFn.hasConditionals) {
      issues.push({
        severity: "warning",
        file: fileName,
        category: "missing_conditional_logic",
        description: `Java method '${jm.name}' contains conditional branching ('if' / 'switch') not clearly mirrored in Rust.`,
        recommendation: "Verify that all edge conditions and branching paths are implemented using 'if' or 'match'.",
      });
    }

    methodsPassed++;
  }

  const criticalCount = issues.filter((i) => i.severity === "critical").length;
  const warningCount = issues.filter((i) => i.severity === "warning").length;

  let status: "passed" | "failed" | "warning" = "passed";
  if (criticalCount > 0) {
    status = "failed";
  } else if (warningCount > 0) {
    status = "warning";
  }

  const totalMethods = javaMethods.length || 1;
  const semanticParityScore = Math.max(
    0,
    Math.min(100, Math.round(((totalMethods - methodsFailed) / totalMethods) * 100))
  );
  const dynamicConfidence = Number(
    Math.max(0.4, Math.min(0.95, 0.55 + (methodsPassed / totalMethods) * 0.35 - warningCount * 0.03)).toFixed(2)
  );

  return {
    agent: "semantic_equivalence",
    status,
    confidence: dynamicConfidence,
    issues,
    metrics: {
      methods_checked: totalMethods,
      methods_passed: methodsPassed,
      methods_failed: methodsFailed,
      placeholder_methods_detected: placeholderCount,
      semantic_parity_score: semanticParityScore,
    },
    execution_time_ms: Date.now() - startTime,
  };
}
