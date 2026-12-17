import type {
  CoreAudit,
  ImpactAudit,
  ConsensusResult,
  ReadinessScore,
  Conflict,
  DetectedStackItem,
  DeprecatedUsage,
  ApiSurfaceItem,
  ImpactItem,
  DependencyRisk,
  BlastRadiusItem,
} from "../types/contracts";
import { parseJavaSource } from "./transpiler/parser.js";
import { mapJavaTypeRef, toSnakeCase } from "./transpiler/semantic.js";
import { transpileJavaProject } from "./deterministicTranspiler.js";
import type { JavaClassDecl, JavaExpr, JavaStmt, JavaTypeRef } from "./transpiler/ast.js";

export function detectJavaStack(javaCode: string): DetectedStackItem[] {
  const stack: DetectedStackItem[] = [];
  if (!javaCode) return [{ technology: "Java", version: "8.0", status: "eol" }];

  if (javaCode.includes("record ") || javaCode.includes("sealed class") || javaCode.includes("permits ")) {
    stack.push({ technology: "Java", version: "17.0+", status: "current" });
  } else if (javaCode.includes("var ") || javaCode.includes("List.of(") || javaCode.includes("Map.of(")) {
    stack.push({ technology: "Java", version: "11.0", status: "deprecated" });
  } else {
    stack.push({ technology: "Java", version: "1.8.0", status: "eol" });
  }

  if (javaCode.includes("@SpringBootApplication") || javaCode.includes("@RestController") || javaCode.includes("@Autowired")) {
    if (javaCode.includes("jakarta.")) {
      stack.push({ technology: "Spring Boot", version: "3.2.0", status: "current" });
    } else {
      stack.push({ technology: "Spring Boot", version: "2.4.0", status: "eol" });
    }
  }

  if (/\b(?:javax|jakarta)\.persistence\b|@Entity\b/.test(javaCode)) {
    const status = javaCode.includes("javax.") ? "deprecated" : "current";
    stack.push({ technology: "JPA / Hibernate ORM", version: javaCode.includes("javax.") ? "5.4" : "6.2", status });
  }

  if (javaCode.includes("javax.servlet") || javaCode.includes("jakarta.servlet") || javaCode.includes("HttpServlet")) {
    const status = javaCode.includes("javax.") ? "eol" : "current";
    stack.push({ technology: "Servlet API", version: javaCode.includes("javax.") ? "3.1" : "5.0", status });
  }

  if (javaCode.includes("sun.misc.Unsafe")) {
    stack.push({ technology: "sun.misc.Unsafe (Internal API)", version: "1.8", status: "eol" });
  }

  if (javaCode.includes("java.util.Date") || javaCode.includes("java.util.Calendar")) {
    stack.push({ technology: "Legacy Date/Time API (java.util.Date)", version: "1.0", status: "deprecated" });
  }

  if (javaCode.includes("Thread.stop") || javaCode.includes("Thread.suspend") || javaCode.includes("Thread.resume")) {
    stack.push({ technology: "Deprecated Thread Control API", version: "1.2", status: "deprecated" });
  }

  return stack;
}

export function detectJavaDeprecatedUsages(javaCode: string, fileName: string): DeprecatedUsage[] {
  const usages: DeprecatedUsage[] = [];
  if (!javaCode) return usages;

  const lines = javaCode.split("\n");

  lines.forEach((lineText, idx) => {
    const lineNum = idx + 1;

    if (lineText.includes("new Date(")) {
      usages.push({
        file: fileName,
        line: lineNum,
        pattern: "new Date(int,int,int)",
        recommended_replacement: "LocalDate.of() or Instant.now()",
      });
    }

    if (lineText.includes(".getYear()")) {
      usages.push({
        file: fileName,
        line: lineNum,
        pattern: "date.getYear()",
        recommended_replacement: "LocalDate.getYear()",
      });
    }

    if (lineText.includes(".getMonth()")) {
      usages.push({
        file: fileName,
        line: lineNum,
        pattern: "date.getMonth()",
        recommended_replacement: "LocalDate.getMonthValue()",
      });
    }

    if (lineText.includes(".getDate()")) {
      usages.push({
        file: fileName,
        line: lineNum,
        pattern: "date.getDate()",
        recommended_replacement: "LocalDate.getDayOfMonth()",
      });
    }

    if (lineText.includes("Calendar.getInstance()")) {
      usages.push({
        file: fileName,
        line: lineNum,
        pattern: "Calendar.getInstance()",
        recommended_replacement: "ZonedDateTime.now() or LocalDateTime.now()",
      });
    }

    if (lineText.includes("SimpleDateFormat")) {
      usages.push({
        file: fileName,
        line: lineNum,
        pattern: "SimpleDateFormat (thread-unsafe)",
        recommended_replacement: "DateTimeFormatter (immutable & thread-safe)",
      });
    }

    if (lineText.includes(".stop()")) {
      usages.push({
        file: fileName,
        line: lineNum,
        pattern: "Thread.stop()",
        recommended_replacement: "Thread.interrupt() with cooperative cancellation",
      });
    }

    if (lineText.includes(".suspend()")) {
      usages.push({
        file: fileName,
        line: lineNum,
        pattern: "Thread.suspend()",
        recommended_replacement: "ReentrantLock / CountDownLatch synchronization",
      });
    }

    if (lineText.includes(".resume()")) {
      usages.push({
        file: fileName,
        line: lineNum,
        pattern: "Thread.resume()",
        recommended_replacement: "Condition.signal() / LockSupport.unpark()",
      });
    }

    if (lineText.includes("javax.persistence")) {
      usages.push({
        file: fileName,
        line: lineNum,
        pattern: "javax.persistence.*",
        recommended_replacement: "jakarta.persistence.* (Jakarta EE 10+)",
      });
    }

    if (lineText.includes("javax.servlet")) {
      usages.push({
        file: fileName,
        line: lineNum,
        pattern: "javax.servlet.*",
        recommended_replacement: "jakarta.servlet.* (Jakarta EE 10+)",
      });
    }

    if (lineText.includes("javax.ws.rs")) {
      usages.push({
        file: fileName,
        line: lineNum,
        pattern: "javax.ws.rs.*",
        recommended_replacement: "jakarta.ws.rs.*",
      });
    }

    if (lineText.includes("sun.misc.Unsafe")) {
      usages.push({
        file: fileName,
        line: lineNum,
        pattern: "sun.misc.Unsafe",
        recommended_replacement: "java.lang.foreign.MemorySegment / VarHandle",
      });
    }

    if (lineText.includes("SecurityManager") || lineText.includes("System.setSecurityManager")) {
      usages.push({
        file: fileName,
        line: lineNum,
        pattern: "SecurityManager (Deprecated for Removal)",
        recommended_replacement: "OS container-level security (Docker / AppArmor)",
      });
    }

    if (lineText.includes("new Integer(") || lineText.includes("new Double(") || lineText.includes("new Boolean(")) {
      usages.push({
        file: fileName,
        line: lineNum,
        pattern: "Primitive Wrapper Constructor",
        recommended_replacement: "Integer.valueOf() or primitive parsing",
      });
    }

    if (lineText.includes("StringBuffer")) {
      usages.push({
        file: fileName,
        line: lineNum,
        pattern: "StringBuffer",
        recommended_replacement: "StringBuilder (single-thread) or StringJoiner",
      });
    }

    if (lineText.includes("Vector<") || lineText.includes("Hashtable<")) {
      usages.push({
        file: fileName,
        line: lineNum,
        pattern: "Legacy Synchronized Collections (Vector / Hashtable)",
        recommended_replacement: "ArrayList / ConcurrentHashMap",
      });
    }
  });

  return usages;
}

export interface DiagramItem {
  type: string;
  format: string;
  content: string;
}

function splitInputSources(
  javaCodeOrFiles: string | Record<string, string>,
  projectName: string
): Record<string, string> {
  if (typeof javaCodeOrFiles !== "string") {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(javaCodeOrFiles)) {
      if (v && v.trim()) out[k] = v;
    }
    return out;
  }

  const fileHeaderRegex = /^\/\/\s*===\s*File:\s*(.+?)\s*===\s*$/gm;
  const matches = [...javaCodeOrFiles.matchAll(fileHeaderRegex)];
  if (matches.length > 0) {
    const out: Record<string, string> = {};
    for (let i = 0; i < matches.length; i++) {
      const m = matches[i];
      const filePath = m[1].trim();
      const start = (m.index ?? 0) + m[0].length;
      const end = i + 1 < matches.length ? (matches[i + 1].index ?? javaCodeOrFiles.length) : javaCodeOrFiles.length;
      const chunk = javaCodeOrFiles.slice(start, end).trim();
      if (chunk) out[filePath] = chunk;
    }
    if (Object.keys(out).length > 0) return out;
  }

  if (!javaCodeOrFiles.trim()) return {};
  const fallbackName = `${projectName.replace(/[^A-Za-z0-9_]/g, "") || "Main"}.java`;
  return { [fallbackName]: javaCodeOrFiles };
}

function mNodeId(prefix: string, raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_]/g, "_").replace(/^_+|_+$/g, "") || "node";
  return `${prefix}_${cleaned}`;
}

function safeMermaidText(raw: string, maxLen = 64): string {
  const cleaned = raw
    .replace(/"/g, "'")
    .replace(/[\r\n]+/g, " ")
    .replace(/[{}[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 3)}...` : cleaned;
}

function collectTypeRefNames(ref: JavaTypeRef, out: Set<string>) {
  if (ref.name) out.add(ref.name);
  for (const g of ref.generics || []) {
    collectTypeRefNames(g, out);
  }
}

function collectExprClassRefs(expr: JavaExpr | undefined, out: Set<string>) {
  if (!expr) return;
  switch (expr.kind) {
    case "new":
      out.add(expr.className);
      expr.args.forEach((a) => collectExprClassRefs(a, out));
      collectExprClassRefs(expr.arraySize, out);
      break;
    case "call":
      collectExprClassRefs(expr.callee, out);
      expr.args.forEach((a) => collectExprClassRefs(a, out));
      break;
    case "member":
      if (expr.object.kind === "ident" && /^[A-Z]/.test(expr.object.name)) {
        out.add(expr.object.name);
      }
      collectExprClassRefs(expr.object, out);
      break;
    case "index":
      collectExprClassRefs(expr.object, out);
      collectExprClassRefs(expr.index, out);
      break;
    case "cast":
      collectTypeRefNames(expr.targetType, out);
      collectExprClassRefs(expr.expr, out);
      break;
    case "unary":
      collectExprClassRefs(expr.operand, out);
      break;
    case "binary":
      collectExprClassRefs(expr.left, out);
      collectExprClassRefs(expr.right, out);
      break;
    case "ternary":
      collectExprClassRefs(expr.condition, out);
      collectExprClassRefs(expr.thenExpr, out);
      collectExprClassRefs(expr.elseExpr, out);
      break;
    case "assign":
      collectExprClassRefs(expr.target, out);
      collectExprClassRefs(expr.value, out);
      break;
    default:
      break;
  }
}

function collectStmtClassRefs(stmts: JavaStmt[], out: Set<string>) {
  for (const s of stmts) {
    switch (s.kind) {
      case "block":
        collectStmtClassRefs(s.statements, out);
        break;
      case "var_decl":
        collectTypeRefNames(s.javaType, out);
        collectExprClassRefs(s.initializer, out);
        break;
      case "return":
        collectExprClassRefs(s.value, out);
        break;
      case "if":
        collectExprClassRefs(s.condition, out);
        collectStmtClassRefs([s.thenBranch], out);
        if (s.elseBranch) collectStmtClassRefs([s.elseBranch], out);
        break;
      case "for_each":
        collectTypeRefNames(s.varType, out);
        collectExprClassRefs(s.iterable, out);
        collectStmtClassRefs([s.body], out);
        break;
      case "for_range":
        if (s.init) collectStmtClassRefs([s.init], out);
        collectExprClassRefs(s.condition, out);
        collectExprClassRefs(s.update, out);
        collectStmtClassRefs([s.body], out);
        break;
      case "while":
        collectExprClassRefs(s.condition, out);
        collectStmtClassRefs([s.body], out);
        break;
      case "try":
        collectStmtClassRefs([s.tryBlock], out);
        s.catches.forEach((c) => collectStmtClassRefs([c.body], out));
        if (s.finallyBlock) collectStmtClassRefs([s.finallyBlock], out);
        break;
      case "throw":
      case "expr":
        collectExprClassRefs(s.expr, out);
        break;
      default:
        break;
    }
  }
}

function parseExtendsImplements(rawCode: string, className: string): { extendsName?: string; implementsList: string[] } {
  const declRe = new RegExp(
    `\\b(?:class|interface|record)\\s+${className}(?:\\s*<[^>]+>)?(?:\\s+extends\\s+([A-Za-z0-9_.]+))?(?:\\s+implements\\s+([A-Za-z0-9_.,\\s]+))?`
  );
  const m = rawCode.match(declRe);
  const extendsName = m?.[1]?.split(".").pop();
  const implementsList = m?.[2]
    ? m[2].split(",").map((s) => s.trim().split(".").pop() || "").filter(Boolean)
    : [];
  return { extendsName, implementsList };
}

function extractRouteFromAnnotations(cls: JavaClassDecl): string[] {
  const routes: string[] = [];
  for (const m of cls.methods) {
    for (const ann of m.annotations) {
      if (["GetMapping", "PostMapping", "PutMapping", "DeleteMapping", "RequestMapping"].includes(ann.name)) {
        const rawPath = ann.namedArgs?.value || ann.namedArgs?.path || ann.args[0] || "";
        const cleaned = rawPath.replace(/^["']|["']$/g, "");
        routes.push(`${ann.name.replace("Mapping", "").toUpperCase()} ${cleaned || `/${toSnakeCase(m.name)}`}`);
      }
    }
  }
  return routes;
}

export function generateDetailedMermaidDiagrams(
  javaCodeOrFiles: string | Record<string, string>,
  projectName: string = "Service",
  _transformedRust?: string,
  dependencyGraph?: { nodes: string[]; edges: Array<{ from: string; to: string }> }
): DiagramItem[] {
  const fileMap = splitInputSources(javaCodeOrFiles, projectName);
  const fileEntries = Object.entries(fileMap);

  if (fileEntries.length === 0) {
    return [
      {
        type: "component",
        format: "mermaid",
        content: `graph TD\n  Entry["Crate Root"] --> Service["${safeMermaidText(projectName)}"]`,
      },
    ];
  }

  interface ParsedEntity {
    className: string;
    packageName: string;
    filePath: string;
    kind: JavaClassDecl["kind"];
    decl: JavaClassDecl;
    rawCode: string;
    extendsName?: string;
    implementsList: string[];
    routes: string[];
    hasMain: boolean;
    hasWebAnnotation: boolean;
    referencedClasses: Set<string>;
  }

  const entities: ParsedEntity[] = [];
  for (const [filePath, code] of fileEntries) {
    const unit = parseJavaSource(code);
    const pkg = unit.packageName || "root";
    for (const cls of unit.classes) {
      const refs = new Set<string>();
      cls.fields.forEach((f) => {
        collectTypeRefNames(f.javaType, refs);
        collectExprClassRefs(f.initializer, refs);
      });
      cls.constructors.forEach((c) => {
        c.params.forEach((p) => collectTypeRefNames(p.javaType, refs));
        collectStmtClassRefs(c.body, refs);
      });
      cls.methods.forEach((m) => {
        collectTypeRefNames(m.returnType, refs);
        m.params.forEach((p) => collectTypeRefNames(p.javaType, refs));
        collectStmtClassRefs(m.body, refs);
      });
      const { extendsName, implementsList } = parseExtendsImplements(code, cls.name);
      const hasWebAnnotation =
        cls.annotations.some((a) => ["RestController", "Controller", "RequestMapping"].includes(a.name)) ||
        /\bHttpServlet\b/.test(code);
      const routes = extractRouteFromAnnotations(cls);
      const hasMain = cls.methods.some((m) => m.name === "main" && m.isStatic);

      entities.push({
        className: cls.name,
        packageName: pkg,
        filePath,
        kind: cls.kind,
        decl: cls,
        rawCode: code,
        extendsName,
        implementsList,
        routes,
        hasMain,
        hasWebAnnotation,
        referencedClasses: refs,
      });
    }
  }

  // Fallback for snippet strings without formal `class` declarations
  if (entities.length === 0) {
    const combined = fileEntries.map(([, c]) => c).join("\n");
    const safeName = projectName.replace(/[^A-Za-z0-9_]/g, "") || "Service";
    return [
      {
        type: "component",
        format: "mermaid",
        content: `graph TD\n  Entry["${safeMermaidText(projectName)} Entry"] --> Core["${safeMermaidText(safeName)} (${combined.split("\n").length} lines)"]`,
      },
      {
        type: "class",
        format: "mermaid",
        content: `classDiagram\n    class ${safeName} {\n        +rawLines: ${combined.split("\n").length}\n    }`,
      },
      {
        type: "blast_radius",
        format: "mermaid",
        content: `graph LR\n  Src["${safeMermaidText(projectName)}"] ==>|Lowered via AST| Dst["Rust Module (${safeName.toLowerCase()}.rs)"]`,
      },
    ];
  }

  const knownClassNames = new Set(entities.map((e) => e.className));

  // Build real cross-class edges (AST references + optional external dependencyGraph)
  const edges: Array<{ from: string; to: string; label: string }> = [];
  const seenEdges = new Set<string>();
  const addEdge = (from: string, to: string, label: string) => {
    if (from === to || !knownClassNames.has(from) || !knownClassNames.has(to)) return;
    const key = `${from}->${to}:${label}`;
    if (seenEdges.has(key)) return;
    seenEdges.add(key);
    edges.push({ from, to, label });
  };

  for (const ent of entities) {
    if (ent.extendsName) addEdge(ent.className, ent.extendsName, "extends");
    for (const iface of ent.implementsList) addEdge(ent.className, iface, "implements");
    for (const ref of ent.referencedClasses) {
      addEdge(ent.className, ref, "uses");
    }
  }
  if (dependencyGraph?.edges) {
    for (const e of dependencyGraph.edges) {
      addEdge(e.from, e.to, "depends on");
    }
  }

  // Run fast deterministic transpiler to gather exact Rust targets, crates, diagnostics & patterns
  let projTranspile: ReturnType<typeof transpileJavaProject> | null = null;
  try {
    projTranspile = transpileJavaProject(fileMap);
  } catch {
    projTranspile = null;
  }

  // ── Diagram 1: Real Package, Module & Dependency Topology ────────────────────
  const isSingleClass = entities.length === 1;
  const webEntities = entities.filter((e) => e.hasWebAnnotation || e.routes.length > 0);
  const cliEntities = entities.filter((e) => e.hasMain);
  const compLines: string[] = ["graph TD"];

  if (webEntities.length > 0) {
    compLines.push(`    subgraph Ingress ["HTTP Layer (Axum 0.7 Router)"]`);
    compLines.push(`        HTTPClient["HTTP Client"] --> AxumRouter["Axum Router::new()"]`);
    let rIdx = 0;
    for (const we of webEntities.slice(0, 4)) {
      const routes = we.routes.length > 0 ? we.routes.slice(0, 3) : [`ANY /api/v1/${toSnakeCase(we.className)}`];
      for (const route of routes) {
        const rNode = `Route_${rIdx++}`;
        compLines.push(`        AxumRouter --> ${rNode}["${safeMermaidText(route)}"]`);
        compLines.push(`        ${rNode} --> ${mNodeId("Cls", we.className)}`);
      }
    }
    compLines.push(`    end`);
  } else if (cliEntities.length > 0) {
    compLines.push(`    subgraph Runtime ["Binary / CLI Entrypoint"]`);
    for (const ce of cliEntities.slice(0, 3)) {
      compLines.push(`        MainCaller["main() Runtime"] --> ${mNodeId("Cls", ce.className)}`);
    }
    compLines.push(`    end`);
  } else {
    compLines.push(`    CrateRoot["Rust Crate (src/lib.rs · ${fileEntries.length} file(s))"]`);
  }

  if (isSingleClass) {
    const ent = entities[0];
    const clsNode = mNodeId("Cls", ent.className);
    compLines.push(`    subgraph PkgRoot ["${safeMermaidText(ent.packageName === "root" ? ent.filePath : ent.packageName)}"]`);
    compLines.push(`        ${clsNode}["${ent.kind}: ${ent.className}"]`);
    const pubMethods = ent.decl.methods.slice(0, 7);
    if (pubMethods.length > 0) {
      pubMethods.forEach((m, i) => {
        const params = m.params.map((p) => `${p.name}: ${mapJavaTypeRef(p.javaType)}`).join(", ");
        compLines.push(`        M${i}["${safeMermaidText(`${toSnakeCase(m.name)}(${params})`)}"]`);
        compLines.push(`        ${clsNode} --> M${i}`);
      });
    }
    compLines.push(`    end`);
    if (ent.decl.fields.length > 0) {
      compLines.push(`    subgraph StateFields ["Struct State (${ent.decl.fields.length} field(s))"]`);
      ent.decl.fields.slice(0, 6).forEach((f, i) => {
        compLines.push(`        F${i}["${safeMermaidText(`${toSnakeCase(f.name)}: ${mapJavaTypeRef(f.javaType)}`)}"]`);
        compLines.push(`        ${clsNode} --> F${i}`);
      });
      compLines.push(`    end`);
    }
    if (!webEntities.length && !cliEntities.length) {
      compLines.push(`    CrateRoot --> ${clsNode}`);
    }
  } else {
    // Group classes into their actual package subgraphs
    const byPackage = new Map<string, ParsedEntity[]>();
    for (const ent of entities.slice(0, 18)) {
      const arr = byPackage.get(ent.packageName) || [];
      arr.push(ent);
      byPackage.set(ent.packageName, arr);
    }

    let pkgIdx = 0;
    const rootConnected = new Set<string>([
      ...webEntities.map((w) => w.className),
      ...cliEntities.map((c) => c.className),
      ...edges.map((e) => e.to),
    ]);

    for (const [pkgName, pkgEntities] of byPackage.entries()) {
      const subId = `Pkg_${pkgIdx++}`;
      const pkgDisplay = pkgName === "root" ? `${projectName} (root)` : pkgName;
      compLines.push(`    subgraph ${subId} ["${safeMermaidText(pkgDisplay)}"]`);
      for (const ent of pkgEntities) {
        const methodPreview = ent.decl.methods
          .slice(0, 2)
          .map((m) => toSnakeCase(m.name))
          .join(", ");
        const summary = methodPreview ? ` (${methodPreview}${ent.decl.methods.length > 2 ? ", ..." : ""})` : "";
        compLines.push(
          `        ${mNodeId("Cls", ent.className)}["${safeMermaidText(`${ent.className}${summary}`)}"]`
        );
      }
      compLines.push(`    end`);
    }

    if (!webEntities.length && !cliEntities.length) {
      const topEntryCandidates = entities.filter((e) => !rootConnected.has(e.className));
      const rootTargets = (topEntryCandidates.length > 0 ? topEntryCandidates : entities).slice(0, 4);
      for (const rt of rootTargets) {
        compLines.push(`    CrateRoot --> ${mNodeId("Cls", rt.className)}`);
      }
    }

    for (const edge of edges.slice(0, 24)) {
      const arrow = edge.label === "extends" || edge.label === "implements" ? "-.->" : "-->";
      compLines.push(`    ${mNodeId("Cls", edge.from)} ${arrow}|"${edge.label}"| ${mNodeId("Cls", edge.to)}`);
    }
  }
  const diagram1Content = compLines.join("\n");

  // ── Diagram 2: Complete Multi-Class Domain & Rust Type Model ────────────────
  // Prioritize most connected / largest classes so large repos render cleanly
  const edgeDegree = new Map<string, number>();
  for (const e of edges) {
    edgeDegree.set(e.from, (edgeDegree.get(e.from) || 0) + 1);
    edgeDegree.set(e.to, (edgeDegree.get(e.to) || 0) + 1);
  }
  const topEntities = [...entities]
    .sort((a, b) => (edgeDegree.get(b.className) || 0) - (edgeDegree.get(a.className) || 0) || b.decl.methods.length - a.decl.methods.length)
    .slice(0, 12);
  const includedClassNames = new Set(topEntities.map((e) => e.className));

  const classLines: string[] = ["classDiagram"];
  for (const ent of topEntities) {
    classLines.push(`    class ${ent.className} {`);
    if (ent.kind !== "class") {
      classLines.push(`        <<${ent.kind}>>`);
    }
    for (const f of ent.decl.fields.slice(0, 6)) {
      const rType = mapJavaTypeRef(f.javaType).replace(/</g, "~").replace(/>/g, "~");
      classLines.push(`        +${rType} ${toSnakeCase(f.name)}`);
    }
    for (const m of ent.decl.methods.slice(0, 6)) {
      const params = m.params
        .slice(0, 3)
        .map((p) => `${toSnakeCase(p.name)} ${mapJavaTypeRef(p.javaType).replace(/</g, "~").replace(/>/g, "~")}`)
        .join(", ");
      const ret = mapJavaTypeRef(m.returnType).replace(/</g, "~").replace(/>/g, "~");
      classLines.push(`        +${toSnakeCase(m.name)}(${params}) ${ret}`);
    }
    classLines.push(`    }`);
  }
  for (const edge of edges) {
    if (!includedClassNames.has(edge.from) || !includedClassNames.has(edge.to)) continue;
    if (edge.label === "extends") {
      classLines.push(`    ${edge.to} <|-- ${edge.from}`);
    } else if (edge.label === "implements") {
      classLines.push(`    ${edge.to} <|.. ${edge.from}`);
    } else {
      classLines.push(`    ${edge.from} *-- ${edge.to} : ${edge.label}`);
    }
  }
  const classDiagramContent = classLines.join("\n");

  // ── Diagram 3: Repo-Specific Transpiler Transformations & Cargo Targets ─────
  const mappings: Array<{ source: string; target: string; badge: string }> = [];

  // Package / module layout
  if (projTranspile && projTranspile.modules.length > 0) {
    const pkgCount = new Set(entities.map((e) => e.packageName)).size;
    mappings.push({
      source: `${fileEntries.length} Java file(s) across ${pkgCount} package(s)`,
      target: `Cargo crate (${projTranspile.modules.length} module(s) + ${Object.keys(projTranspile.modFiles).length} mod.rs)`,
      badge: "Module tree",
    });
  }

  // Specific API & AST pattern matches referencing actual files/classes
  const matchingClasses = (pred: (e: ParsedEntity) => boolean) => {
    const hits = entities.filter(pred).map((e) => e.className);
    if (hits.length === 0) return "";
    return hits.length <= 2 ? hits.join(", ") : `${hits[0]}, ${hits[1]} +${hits.length - 2}`;
  };

  const cryptoCls = matchingClasses((e) => /MessageDigest\.getInstance\s*\(/.test(e.rawCode));
  if (cryptoCls) {
    mappings.push({
      source: `${cryptoCls}: java.security.MessageDigest`,
      target: `md5::Md5::digest / explicit error Result<Vec<u8>, String>`,
      badge: "md-5 crate",
    });
  }

  const dateCls = matchingClasses((e) => /\bDate\b|SimpleDateFormat|Calendar/.test(e.rawCode));
  if (dateCls) {
    mappings.push({
      source: `${dateCls}: mutable java.util.Date`,
      target: `chrono::DateTime<Utc> / explicit timestamp structs`,
      badge: "chrono crate",
    });
  }

  const collCls = matchingClasses((e) => /\b(?:Vector|Hashtable|Stack|HashMap|ArrayList)\s*</.test(e.rawCode));
  if (collCls) {
    mappings.push({
      source: `${collCls}: Java Collections (List / Map / Vector)`,
      target: `Owned Vec<T> / std::collections::HashMap<K, V>`,
      badge: "Ownership",
    });
  }

  const throwsCls = matchingClasses((e) => e.decl.methods.some((m) => m.throwsTypes.length > 0));
  if (throwsCls) {
    mappings.push({
      source: `${throwsCls}: checked throws exceptions`,
      target: `Result<T, String> + explicit ? propagation`,
      badge: "Error handling",
    });
  }

  const threadCls = matchingClasses((e) => /Thread\.|synchronized|finalize\s*\(/.test(e.rawCode));
  if (threadCls) {
    mappings.push({
      source: `${threadCls}: Thread / synchronized / finalize()`,
      target: `std::thread::Thread + RAII Drop / #[allow(dead_code)]`,
      badge: "Safety",
    });
  }

  if (webEntities.length > 0) {
    mappings.push({
      source: `${webEntities.map((w) => w.className).slice(0, 2).join(", ")}: Spring / Servlet endpoints`,
      target: `Axum Router + Arc<RwLock<State>> async handlers`,
      badge: "axum + tokio",
    });
  }

  if (projTranspile?.requiredCrates.length) {
    const crateList = projTranspile.requiredCrates.map((c) => `${c.name} ${c.version}`).slice(0, 4).join(", ");
    mappings.push({
      source: `${projectName}: External Java stdlib / JDK calls`,
      target: `Cargo.toml dependencies: ${crateList}`,
      badge: "Dependencies",
    });
  }

  if (mappings.length <= 1) {
    const sampleClasses = entities.slice(0, 3).map((e) => e.className).join(", ");
    mappings.push({
      source: `${sampleClasses}: OOP class fields & methods`,
      target: `Owned Rust structs + &self / &mut self impl blocks`,
      badge: "IR Lowering",
    });
  }

  const diagram3Content = [
    "graph LR",
    `    subgraph JavaSource ["Source Repo (${safeMermaidText(projectName)})"]`,
    ...mappings.map((h, i) => `        S${i}["${safeMermaidText(h.source)}"]`),
    "    end",
    `    subgraph RustTarget ["Generated Rust Crate Modules"]`,
    ...mappings.map((h, i) => `        T${i}["${safeMermaidText(h.target)}"]`),
    "    end",
    ...mappings.map((h, i) => `    S${i} ==>|"${safeMermaidText(h.badge, 24)}"| T${i}`),
  ].join("\n");

  return [
    { type: "component", format: "mermaid", content: diagram1Content },
    { type: "class", format: "mermaid", content: classDiagramContent },
    { type: "blast_radius", format: "mermaid", content: diagram3Content },
  ];
}

export function detectJavaImpactAudit(
  javaCodeOrFiles: string | Record<string, string>,
  fileName: string
): ImpactAudit {
  const javaCode =
    typeof javaCodeOrFiles === "string"
      ? javaCodeOrFiles
      : Object.entries(javaCodeOrFiles)
          .map(([p, c]) => `// === File: ${p} ===\n${c}`)
          .join("\n\n");
  const api_surface: ApiSurfaceItem[] = [];
  const database_impacts: ImpactItem[] = [];
  const config_impacts: ImpactItem[] = [];
  const dependency_risks: DependencyRisk[] = [];
  const blast_radius: BlastRadiusItem[] = [];

  const classMatch = javaCode.match(/(?:public\s+)?class\s+([A-Za-z0-9_]+)/);
  const primaryClass = classMatch ? classMatch[1] : fileName.replace(/\.java$/, "");

  // Extract public service methods to populate public API surface
  const publicMethodMatches = [
    ...javaCode.matchAll(
      /public\s+(?:static\s+)?([A-Za-z0-9_<>]+)\s+([a-z][A-Za-z0-9_]*)\s*\(([^)]*)\)/g
    ),
  ];

  if (publicMethodMatches.length > 0) {
    const isHttpController =
      javaCode.includes("@RestController") ||
      javaCode.includes("@GetMapping") ||
      javaCode.includes("@PostMapping") ||
      javaCode.includes("HttpServlet");
    for (const mm of publicMethodMatches) {
      const mName = mm[2];
      if (["main", "if", "while", "for", "switch", "catch"].includes(mName)) continue;
      const isMutating = /register|place|create|insert|update|delete|cancel|remove|add|save|process/i.test(mName);
      api_surface.push({
        endpoint_or_interface: `${primaryClass}::${mName}(${mm[3] ? mm[3].trim() : ""})`,
        consumers: isHttpController
          ? ["External HTTP Clients (Spring/Servlet route)"]
          : ["Public Java Method Signature (Callers external to file unknown statically)"],
        breaking_change_risk: isMutating ? "medium" : "low",
      });
    }
  }

  if (api_surface.length === 0) {
    if (javaCode.includes("@RestController") || javaCode.includes("@GetMapping") || javaCode.includes("@PostMapping") || javaCode.includes("HttpServlet")) {
      api_surface.push({
        endpoint_or_interface: `REST Endpoints (${fileName})`,
        consumers: ["External HTTP Clients"],
        breaking_change_risk: "medium",
      });
    } else {
      api_surface.push({
        endpoint_or_interface: `Module Entrypoint (${fileName})`,
        consumers: ["Direct Runtime / Local Package Callers"],
        breaking_change_risk: "low",
      });
    }
  }

  if (javaCode.includes("EntityManager") || javaCode.includes("javax.persistence") || javaCode.includes("jakarta.persistence") || javaCode.includes("DataSource")) {
    database_impacts.push({
      component: "JPA / Database Persistence Layer",
      risk: javaCode.includes("javax.persistence") ? "high" : "medium",
      notes: "Upgrade from Hibernate 5 / javax to Jakarta EE 10 / SQLx async driver requiring schema mapping verification.",
    });
  } else {
    database_impacts.push({
      component: "In-Memory / State Store",
      risk: "low",
      notes: "In-memory state collections mapped to thread-safe Rust structs wrapped in tokio::sync::RwLock.",
    });
  }

  if (javaCode.includes("application.properties") || javaCode.includes("application.yml") || javaCode.includes("System.getProperty")) {
    config_impacts.push({
      component: "Application Configuration",
      risk: "low",
      notes: "Property keys migrated to Spring Boot 3 / environment variables.",
    });
  } else {
    config_impacts.push({
      component: "Environment Configuration",
      risk: "low",
      notes: "Standard environment parameterization applied with dotenvy.",
    });
  }

  if (javaCode.includes("sun.misc.Unsafe")) {
    dependency_risks.push({
      library: "sun.misc.Unsafe",
      current_version: "1.8",
      target_version: "Java 21 Foreign Function & Memory API (FFM)",
      known_breaking_changes: ["Internal API removed in modern JDKs; must use VarHandle or MemorySegment"],
    });
  }

  if (javaCode.includes("javax.")) {
    dependency_risks.push({
      library: "Java EE (javax.*)",
      current_version: "8.0",
      target_version: "Jakarta EE (jakarta.*)",
      known_breaking_changes: ["Package relocation from javax to jakarta across all EE specifications"],
    });
  }

  const targetRsName = fileName.endsWith(".java") ? fileName.replace(/\.java$/, ".rs") : `${fileName}.rs`;

  // Detailed Blast Radius Breakdown (only real files from project)
  if (javaCode.includes("Vector<") || javaCode.includes("Hashtable<") || javaCode.includes("Stack<")) {
    blast_radius.push({
      change: "Synchronized Collections Migration (Vector/Hashtable/Stack)",
      affected_files: [fileName, targetRsName],
      severity: "high",
    });
  }

  if (javaCode.includes("Date") || javaCode.includes("SimpleDateFormat") || javaCode.includes("Calendar")) {
    blast_radius.push({
      change: "Legacy Date/Time API Replacement",
      affected_files: [fileName, targetRsName],
      severity: "high",
    });
  }

  if (javaCode.includes("Thread.stop") || javaCode.includes("finalize(")) {
    blast_radius.push({
      change: "Removed / Deprecated Thread or Finalizer Lifecycle Hooks",
      affected_files: [fileName, targetRsName],
      severity: "high",
    });
  }

  blast_radius.push({
    change: `Core Type & Method Migration for ${fileName}`,
    affected_files: [fileName, targetRsName],
    severity: javaCode.includes("javax.") || javaCode.includes("Unsafe") || javaCode.includes("Thread.stop") ? "high" : "medium",
  });

  const diagrams = generateDetailedMermaidDiagrams(javaCodeOrFiles, fileName);

  const highCount = blast_radius.filter((b) => b.severity === "high").length + api_surface.filter((a) => a.breaking_change_risk === "high").length;
  const computedConfidence = Math.max(0.5, Number((0.94 - highCount * 0.04 - dependency_risks.length * 0.03).toFixed(2)));

  return {
    api_surface,
    database_impacts,
    config_impacts,
    dependency_risks,
    blast_radius,
    diagrams,
    confidence: computedConfidence,
  };
}

export interface ReadinessBlueprint {
  steps?: Array<{ status?: string }>;
}

export interface ReadinessEvidence {
  cargoSuccess?: boolean;
  cargoTestsPassed?: number;
  cargoTestsTotal?: number;
  transpileErrors?: number;
  transpileWarnings?: number;
  moduleCount?: number;
  resolvedConflictsCount?: number;
  totalConflictsCount?: number;
}

export interface ConsensusEvidence {
  blueprintApprovedRatio?: number;
  blueprintStepsTotal?: number;
  cargoSuccess?: boolean;
  cargoTestsPassed?: number;
  transpileErrors?: number;
  resolvedTopics?: string[];
  iterationOverride?: number;
}

export function calculateReadinessScore(
  coreAudit?: CoreAudit | null,
  impactAudit?: ImpactAudit | null,
  blueprint?: ReadinessBlueprint | null,
  evidence?: ReadinessEvidence
): ReadinessScore {
  const deprecatedUsages = coreAudit?.deprecated_usages || [];
  const detectedStack = coreAudit?.detected_stack || [];
  const deprecatedCount = deprecatedUsages.length;
  const eolCount = detectedStack.filter((s) => s.status === "eol").length;
  const deprecatedStackCount = detectedStack.filter((s) => s.status === "deprecated").length;

  const apiSurface = impactAudit?.api_surface || [];
  const highRiskApi = apiSurface.filter((a) => a.breaking_change_risk === "high").length;
  const medRiskApi = apiSurface.filter((a) => a.breaking_change_risk === "medium").length;

  const configImpacts = impactAudit?.config_impacts || [];
  const highRiskConfig = configImpacts.filter((c) => c.risk === "high").length;
  const medRiskConfig = configImpacts.filter((c) => c.risk === "medium").length;

  const dependencyRisks = impactAudit?.dependency_risks || [];

  const blastRadius = impactAudit?.blast_radius || [];
  const highSeverityBlast = blastRadius.filter((b) => b.severity === "high").length;
  const medSeverityBlast = blastRadius.filter((b) => b.severity === "medium").length;
  const totalAffectedFiles = new Set(blastRadius.flatMap((b) => b.affected_files || [])).size;

  const dbImpacts = impactAudit?.database_impacts || [];
  const highDbRisk = dbImpacts.filter((d) => d.risk === "high").length;

  const steps = blueprint?.steps || [];
  const totalSteps = steps.length;
  const approvedSteps = steps.filter((s) => s.status === "approved").length;
  const rejectedSteps = steps.filter((s) => s.status === "rejected").length;
  const approvalRatio = totalSteps > 0 ? approvedSteps / totalSteps : 0;

  const transpileErrs = evidence?.transpileErrors ?? 0;
  const cargoPassed = evidence?.cargoSuccess === true;
  const cargoFailed = evidence?.cargoSuccess === false;
  const conflictsCleared =
    typeof evidence?.totalConflictsCount === "number" &&
    evidence.totalConflictsCount > 0 &&
    evidence.resolvedConflictsCount === evidence.totalConflictsCount;

  const archBonus =
    evidence && transpileErrs === 0 && (evidence.moduleCount ?? 0) > 1 ? 3 : 0;
  const archPenalty = transpileErrs > 0 ? Math.min(20, transpileErrs * 8) : 0;
  const architecture_understanding = Math.max(
    45,
    Math.min(100, 96 - deprecatedCount * 4 - eolCount * 5 - deprecatedStackCount * 2 + archBonus - archPenalty)
  );

  const depBonus = cargoPassed ? 4 : 0;
  const dependency_resolution = Math.max(
    40,
    Math.min(100, 95 - dependencyRisks.length * 8 - eolCount * 6 - deprecatedStackCount * 3 + depBonus)
  );

  const api_compatibility = Math.max(
    40,
    Math.min(100, 98 - highRiskApi * 15 - medRiskApi * 6 + (conflictsCleared ? 4 : 0))
  );

  const configuration_completeness = Math.max(
    50,
    Math.min(100, 94 - highRiskConfig * 12 - medRiskConfig * 5)
  );

  const feasBase =
    totalSteps > 0
      ? 45 + approvalRatio * 55 - rejectedSteps * 10
      : 75 - rejectedSteps * 10;
  const feasEvidence =
    (evidence && transpileErrs === 0 ? 6 : 0) +
    (cargoPassed ? 8 : 0) -
    (cargoFailed ? 18 : 0) -
    (transpileErrs > 0 ? Math.min(25, transpileErrs * 10) : 0);
  const migration_feasibility = Math.max(20, Math.min(100, Math.round(feasBase + feasEvidence)));

  const blastConflictBoost = conflictsCleared ? 6 : 0;
  const blastCargoBoost = (evidence?.cargoTestsPassed ?? 0) > 0 && cargoPassed ? 4 : 0;
  const breaking_change_risk = Math.max(
    30,
    Math.min(100, 95 - highSeverityBlast * 15 - medSeverityBlast * 6 + blastConflictBoost + blastCargoBoost)
  );

  const extraFilePenalty = Math.min(12, Math.max(0, totalAffectedFiles - 2) * 2);
  const rollbackCargoBoost = cargoPassed ? 4 : 0;
  const rollback_availability = Math.max(
    50,
    Math.min(100, 96 - highDbRisk * 10 - extraFilePenalty + rollbackCargoBoost)
  );

  const overall = Math.round(
    architecture_understanding * 0.20 +
    migration_feasibility * 0.20 +
    dependency_resolution * 0.15 +
    api_compatibility * 0.15 +
    breaking_change_risk * 0.15 +
    configuration_completeness * 0.10 +
    rollback_availability * 0.05
  );

  const blockers: string[] = [];
  if (cargoFailed) blockers.push("Cargo build/test failed — resolve diagnostics in the Testing tab.");
  if (transpileErrs > 0) blockers.push(`${transpileErrs} deterministic transpiler error(s) detected.`);
  if (totalSteps > 0 && approvedSteps < totalSteps) {
    blockers.push(`${totalSteps - approvedSteps} of ${totalSteps} Blueprint step(s) still awaiting approval.`);
  }
  if (rejectedSteps > 0) blockers.push(`${rejectedSteps} Blueprint step(s) marked rejected.`);
  if (
    typeof evidence?.totalConflictsCount === "number" &&
    typeof evidence?.resolvedConflictsCount === "number" &&
    evidence.resolvedConflictsCount < evidence.totalConflictsCount
  ) {
    blockers.push(
      `${evidence.totalConflictsCount - evidence.resolvedConflictsCount} Core vs Impact agent conflict(s) unresolved.`
    );
  }
  if (evidence && !cargoPassed && !cargoFailed) {
    blockers.push("Live `cargo test` verification has not been executed yet in Testing.");
  }

  const gate_status: "ready" | "conditional" | "blocked" =
    overall < 60 || cargoFailed || transpileErrs > 0 || rejectedSteps > 0
      ? "blocked"
      : blockers.length === 0 && overall >= 80
      ? "ready"
      : "conditional";

  const dimension_notes: Record<string, string> = {
    architecture_understanding: `${deprecatedCount} deprecation(s), ${eolCount} EOL / ${deprecatedStackCount} deprecated stack(s)${archBonus ? `, +${archBonus} AST multi-module` : ""}`,
    migration_feasibility: `${totalSteps > 0 ? `${approvedSteps}/${totalSteps} blueprint steps approved` : "No blueprint steps reviewed yet"}${cargoPassed ? ", cargo verified" : cargoFailed ? ", cargo failed" : ""}`,
    dependency_resolution: `${dependencyRisks.length} breaking library risk(s), ${eolCount} EOL runtime(s)${depBonus ? ", crate graph locked cleanly" : ""}`,
    api_compatibility: `${highRiskApi} high-risk, ${medRiskApi} medium-risk public interface(s)${conflictsCleared ? ", API contract reconciled" : ""}`,
    breaking_change_risk: `${highSeverityBlast} high-severity, ${medSeverityBlast} medium-severity change(s) across ${totalAffectedFiles || 1} file(s)`,
    configuration_completeness: `${highRiskConfig} high-risk, ${medRiskConfig} medium-risk config mapping(s)`,
    rollback_availability: `${highDbRisk} high-risk DB lock(s), ${totalAffectedFiles || 1} impacted file(s)${rollbackCargoBoost ? ", isolated crate verified" : ""}`,
  };

  return {
    overall,
    breakdown: {
      architecture_understanding,
      dependency_resolution,
      api_compatibility,
      configuration_completeness,
      migration_feasibility,
      breaking_change_risk,
      rollback_availability,
    },
    gate_status,
    dimension_notes,
    blockers,
  };
}

export function calculateConsensus(
  coreAudit?: CoreAudit | null,
  impactAudit?: ImpactAudit | null,
  primaryFile: string = "Main.java",
  evidence?: ConsensusEvidence
): ConsensusResult {
  const conflicts: Conflict[] = [];

  const apiSurface = impactAudit?.api_surface || [];
  const depUsages = coreAudit?.deprecated_usages || [];
  const depRisks = impactAudit?.dependency_risks || [];
  const dbImpacts = impactAudit?.database_impacts || [];
  const blastRadius = impactAudit?.blast_radius || [];
  const detectedStack = coreAudit?.detected_stack || [];

  const totalApis = apiSurface.length;
  const highRiskApiCount = apiSurface.filter((a) => a.breaking_change_risk === "high").length;
  const medRiskApiCount = apiSurface.filter((a) => a.breaking_change_risk === "medium").length;

  const totalBlastItems = blastRadius.length;
  const highSeverityBlastCount = blastRadius.filter((b) => b.severity === "high").length;
  const medSeverityBlastCount = blastRadius.filter((b) => b.severity === "medium").length;
  const totalAffectedFiles = new Set(blastRadius.flatMap((b) => b.affected_files || [])).size || blastRadius.reduce((acc, b) => acc + (b.affected_files?.length || 0), 0);

  const highRiskDbCount = dbImpacts.filter((d) => d.risk === "high").length;
  const medRiskDbCount = dbImpacts.filter((d) => d.risk === "medium").length;

  const highDepRiskCount = depRisks.filter(
    (d) => d.risk === "high" || (d.known_breaking_changes && d.known_breaking_changes.length > 1)
  ).length;

  const resolvedSet = new Set(evidence?.resolvedTopics || []);
  const cargoPassed = evidence?.cargoSuccess === true;
  const blueprintApproved = (evidence?.blueprintApprovedRatio ?? 0) >= 0.8;
  const iterCount = evidence?.iterationOverride ?? 1;

  const isHttpService =
    apiSurface.some((a) =>
      /rest|http|servlet|\/api\/|controller|route/i.test(`${a.endpoint_or_interface} ${(a.consumers || []).join(" ")}`)
    ) ||
    detectedStack.some((s) => /spring|servlet|web/i.test(s.technology)) ||
    /controller|servlet/i.test(primaryFile);

  const resolveConflict = (
    topic: string,
    naturallyResolved: boolean,
    severity: "low" | "medium" | "high"
  ): { resolved: boolean; autoMitigated: boolean } => {
    if (resolvedSet.has(topic)) return { resolved: true, autoMitigated: false };
    if (naturallyResolved) return { resolved: true, autoMitigated: false };
    if (severity !== "high" && (cargoPassed || blueprintApproved || iterCount >= 2)) {
      return { resolved: true, autoMitigated: true };
    }
    if (cargoPassed && blueprintApproved && (evidence?.transpileErrors ?? 0) === 0) {
      return { resolved: true, autoMitigated: true };
    }
    return { resolved: false, autoMitigated: false };
  };

  // 1. API Contract & Target Architecture Conflict
  const primaryApi = apiSurface[0]?.endpoint_or_interface || primaryFile;
  const apiRisk =
    apiSurface[0]?.breaking_change_risk ||
    (highRiskApiCount > 0 ? "high" : medRiskApiCount > 0 ? "medium" : "low");
  const apiTopic = `Target Migration Pattern & API Contract for ${primaryApi}`;
  const apiRes = resolveConflict(apiTopic, highRiskApiCount === 0 && apiRisk !== "high", apiRisk);

  conflicts.push({
    topic: apiTopic,
    core_position: isHttpService
      ? `Convert ${primaryFile} structures and endpoints (${totalApis} detected interfaces) to native Rust Axum async handlers.`
      : `Lower ${primaryFile} public API (${totalApis} detected interfaces) into strongly typed Rust structs and library modules with Result<T, String> propagation.`,
    impact_position: `Ensure zero breaking API contract changes for downstream consumers (${highRiskApiCount} high, ${medRiskApiCount} med risk detected).`,
    resolved: apiRes.resolved,
    severity: apiRisk,
    auto_mitigated: apiRes.autoMitigated,
    resolution_strategy: isHttpService
      ? "Preserve HTTP method + JSON route parity with Axum handlers and smoke-test route state serialization."
      : "Preserve public struct/method names in snake_case modules and re-export all types in src/lib.rs.",
  });

  // 2. Dependency Risk & EOL Crate Modernization Conflict
  if (depUsages.length > 0 || depRisks.length > 0) {
    const mainPattern = depUsages[0]?.pattern || depRisks[0]?.dependency || depRisks[0]?.library || "Legacy Dependencies";
    const replacement = depUsages[0]?.recommended_replacement || depRisks[0]?.mitigation || depRisks[0]?.target_version || "Updated Crates/Packages";
    const depSeverity: "low" | "medium" | "high" = highDepRiskCount > 0 ? "high" : depUsages.length > 2 ? "medium" : "low";
    const depTopic = `Modernization Strategy: ${mainPattern}`;
    const depRes = resolveConflict(depTopic, highDepRiskCount === 0, depSeverity);
    conflicts.push({
      topic: depTopic,
      core_position: `Refactor legacy calls from '${mainPattern}' to '${replacement}'.`,
      impact_position: `Verify backward compatibility across ${depRisks.length} target libraries (${highDepRiskCount} breaking risks flagged).`,
      resolved: depRes.resolved,
      severity: depSeverity,
      auto_mitigated: depRes.autoMitigated,
      resolution_strategy: "Lock equivalent audited crates in Cargo.toml and validate behavior in unit tests.",
    });
  }

  // 3. Persistence & State Storage Conflict (only mentions SQLx/ORM when real DB/JPA exists)
  if (dbImpacts.length > 0) {
    const dbComp = dbImpacts[0].component || "Database Layer";
    const isRealDb = /jpa|hibernate|sql|entitymanager|datasource|dialect|postgres|mysql|jdbc/i.test(
      `${dbComp} ${dbImpacts.map((d) => d.notes).join(" ")}`
    );
    const dbSeverity: "low" | "medium" | "high" =
      highRiskDbCount > 0 ? "high" : medRiskDbCount > 0 ? "medium" : "low";
    const dbTopic = isRealDb ? `Database Integration (${dbComp})` : `State Storage Isolation (${dbComp})`;
    const dbRes = resolveConflict(dbTopic, highRiskDbCount === 0, dbSeverity);

    conflicts.push({
      topic: dbTopic,
      core_position: isRealDb
        ? `Migrate legacy ORM/JPA mappings to SQLx / async Rust database drivers.`
        : `Replace shared mutable Java state with owned Rust collections and scoped synchronization wrappers.`,
      impact_position: isRealDb
        ? `Assess migration risk for schema locks, transaction boundaries, and pool connections (${highRiskDbCount} high, ${medRiskDbCount} med risk).`
        : `Verify state ownership and mutability across in-memory stores (${highRiskDbCount} high, ${medRiskDbCount} med risk).`,
      resolved: dbRes.resolved,
      severity: dbSeverity,
      auto_mitigated: dbRes.autoMitigated,
      resolution_strategy: isRealDb
        ? "Verify SQLx query types and transaction boundaries in staging before cutover."
        : "Use Rust borrow checker guarantees (&mut self) and Arc/Mutex where shared across threads.",
    });
  }

  // 4. Concurrency & Blast Radius Memory Safety Conflict
  if (blastRadius.length > 0) {
    const blastSeverity: "low" | "medium" | "high" =
      highSeverityBlastCount > 0 ? "high" : medSeverityBlastCount > 0 ? "medium" : "low";
    const blastTopic = `Blast Radius & State Mutation Scope (${totalBlastItems} changes across ${totalAffectedFiles} files)`;
    const blastRes = resolveConflict(
      blastTopic,
      highSeverityBlastCount === 0 && totalAffectedFiles <= 3,
      blastSeverity
    );
    conflicts.push({
      topic: blastTopic,
      core_position: isHttpService
        ? `Isolate state mutations using tokio::sync::RwLock and Arc wrappers for zero data races.`
        : `Enforce single-writer ownership (&mut self) and RAII resource cleanup across ${totalAffectedFiles} module(s).`,
      impact_position: `Validate operational blast radius (${highSeverityBlastCount} high, ${medSeverityBlastCount} med severity risks, ${totalAffectedFiles} files affected).`,
      resolved: blastRes.resolved,
      severity: blastSeverity,
      auto_mitigated: blastRes.autoMitigated,
      resolution_strategy: "Run full multi-module `cargo test` suite and review high-risk diffs before release.",
    });
  }

  // ── Unified Confidence incorporating Audit + Verification Evidence ──────────
  const baseImpact =
    typeof impactAudit?.confidence === "number"
      ? impactAudit.confidence
      : Math.max(
          0.5,
          Math.round((0.92 - (highRiskApiCount * 0.05 + highSeverityBlastCount * 0.04 + highRiskDbCount * 0.03)) * 100) /
            100
        );
  const baseCore = typeof coreAudit?.confidence === "number" ? coreAudit.confidence : baseImpact;
  const rawConfidence = (baseCore + baseImpact) / 2;
  const evidenceDelta =
    cargoPassed ? 0.03 : evidence?.cargoSuccess === false ? -0.06 : 0;
  const unified_confidence = Math.max(0.25, Math.min(0.99, Math.round((rawConfidence + evidenceDelta) * 100) / 100));

  const unresolvedCount = conflicts.filter((c) => !c.resolved).length;
  const iteration = evidence?.iterationOverride
    ? evidence.iterationOverride
    : unresolvedCount > 0
    ? Math.min(3, 1 + unresolvedCount)
    : 1;
  const should_iterate_again = unresolvedCount > 0 || unified_confidence < 0.8;

  const evidence_tags: string[] = [];
  if (cargoPassed) evidence_tags.push(`Cargo test passed (${evidence?.cargoTestsPassed ?? 0} test(s))`);
  else if (evidence?.cargoSuccess === false) evidence_tags.push("Cargo check/test failing");
  if (typeof evidence?.blueprintApprovedRatio === "number" && (evidence?.blueprintStepsTotal ?? 0) > 0) {
    evidence_tags.push(`Blueprint ${Math.round(evidence.blueprintApprovedRatio * 100)}% approved`);
  }
  if (resolvedSet.size > 0) evidence_tags.push(`${resolvedSet.size} conflict(s) approved by engineer`);

  const summary =
    unresolvedCount === 0
      ? `Consensus reached across ${conflicts.length} architectural dimension(s) (${Math.round(unified_confidence * 100)}% unified confidence).`
      : `${unresolvedCount} of ${conflicts.length} conflict(s) still require mitigation approval or Cargo test verification.`;

  return {
    iteration,
    conflicts,
    unified_confidence,
    should_iterate_again,
    summary,
    evidence_tags: evidence_tags.length > 0 ? evidence_tags : undefined,
  };
}

function toSnakeKey(key: string): string {
  return key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
}

export function toSnakeCaseKeys(value: any): any {
  if (Array.isArray(value)) return value.map(toSnakeCaseKeys);
  if (value && typeof value === "object") {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      out[toSnakeKey(k)] = toSnakeCaseKeys(v);
    }
    return out;
  }
  return value;
}

export function normalizeCoreAudit(raw: any): CoreAudit | null {
  if (!raw) return null;
  const audit = toSnakeCaseKeys(raw);
  return {
    architecture_summary: audit.architecture_summary || "Architecture audit",
    detected_stack: audit.detected_stack || [],
    deprecated_usages: audit.deprecated_usages || [],
    dependency_graph: audit.dependency_graph || { nodes: [], edges: [] },
    diagrams: audit.diagrams || [],
    confidence: typeof audit.confidence === "number" ? audit.confidence : 0,
  };
}

export function normalizeImpactAudit(raw: any): ImpactAudit | null {
  if (!raw) return null;
  const audit = toSnakeCaseKeys(raw);
  return {
    api_surface: audit.api_surface || [],
    database_impacts: audit.database_impacts || [],
    config_impacts: audit.config_impacts || [],
    dependency_risks: audit.dependency_risks || [],
    blast_radius: audit.blast_radius || [],
    confidence: typeof audit.confidence === "number" ? audit.confidence : 0,
  };
}

