import type {
  CrateDependency,
  JavaClassDecl,
  JavaCompilationUnit,
  JavaConstructorDecl,
  JavaExpr,
  JavaMethodDecl,
  JavaStmt,
  JavaTypeRef,
  RustFieldIR,
  RustFnIR,
  RustModuleIR,
  RustParamIR,
  RustStructIR,
  TranspileDiagnostic,
} from "./ast";

const BASE_TYPE_MAP: Record<string, string> = {
  String: "String",
  CharSequence: "String",
  StringBuffer: "String",
  StringBuilder: "String",
  int: "i32",
  Integer: "i32",
  long: "i64",
  Long: "i64",
  double: "f64",
  Double: "f64",
  float: "f32",
  Float: "f32",
  boolean: "bool",
  Boolean: "bool",
  byte: "u8",
  Byte: "u8",
  short: "i16",
  Short: "i16",
  char: "char",
  Character: "char",
  void: "()",
  Date: "String",
  Object: "serde_json::Value",
  Exception: "String",
  Throwable: "String",
  Thread: "std::thread::Thread",
  SecurityManager: "Option<()>",
  var: "_",
};

const PRIMITIVE_JAVA_TYPES = new Set([
  "int",
  "long",
  "double",
  "float",
  "boolean",
  "byte",
  "short",
  "char",
  "void",
]);

const COLLECTION_TYPES = new Set([
  "List",
  "ArrayList",
  "Vector",
  "Collection",
  "Iterable",
  "Stack",
  "Set",
  "HashSet",
  "TreeSet",
  "Map",
  "HashMap",
  "Hashtable",
  "ConcurrentHashMap",
  "TreeMap",
]);

const MUTATING_METHODS = new Set([
  "add",
  "addAll",
  "push",
  "put",
  "putAll",
  "insert",
  "set",
  "remove",
  "clear",
  "append",
  "pop",
  "retain",
]);

const SUPPORTED_STATIC_CALLS = new Set([
  "Math.round",
  "Math.abs",
  "Math.max",
  "Math.min",
  "Math.sqrt",
  "Math.pow",
  "Math.floor",
  "Math.ceil",
  "Optional.ofNullable",
  "Optional.of",
  "Optional.empty",
  "String.format",
  "String.valueOf",
  "System.out.println",
  "System.out.print",
  "System.err.println",
  "System.currentTimeMillis",
  "System.getSecurityManager",
  "MessageDigest.getInstance",
  "Arrays.asList",
  "List.of",
  "Set.of",
  "Map.of",
]);

export function toSnakeCase(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/__+/g, "_")
    .toLowerCase();
}

export function mapJavaTypeRef(ref: JavaTypeRef): string {
  const base = ref.name;
  let inner: string;

  if (base === "List" || base === "ArrayList" || base === "Vector" || base === "Collection" || base === "Iterable" || base === "Stack") {
    const t0 = ref.generics[0] ? mapJavaTypeRef(ref.generics[0]) : "String";
    inner = `Vec<${t0}>`;
  } else if (base === "Set" || base === "HashSet" || base === "TreeSet") {
    const t0 = ref.generics[0] ? mapJavaTypeRef(ref.generics[0]) : "String";
    inner = `std::collections::HashSet<${t0}>`;
  } else if (base === "Map" || base === "HashMap" || base === "Hashtable" || base === "ConcurrentHashMap" || base === "TreeMap") {
    const k = ref.generics[0] ? mapJavaTypeRef(ref.generics[0]) : "String";
    const v = ref.generics[1] ? mapJavaTypeRef(ref.generics[1]) : "String";
    inner = `std::collections::HashMap<${k}, ${v}>`;
  } else if (base === "Optional") {
    const t0 = ref.generics[0] ? mapJavaTypeRef(ref.generics[0]) : "String";
    inner = `Option<${t0}>`;
  } else if (BASE_TYPE_MAP[base]) {
    inner = BASE_TYPE_MAP[base];
  } else {
    inner = base;
  }

  for (let d = 0; d < ref.arrayDims; d++) {
    inner = `Vec<${inner}>`;
  }
  return inner;
}

function defaultExprForBaseType(baseRustType: string): string {
  if (baseRustType === "i32" || baseRustType === "i64" || baseRustType === "i16" || baseRustType === "u8") return "0";
  if (baseRustType === "f64" || baseRustType === "f32") return "0.0";
  if (baseRustType === "bool") return "false";
  if (baseRustType === "char") return "'\\0'";
  if (baseRustType === "String") return "String::new()";
  if (baseRustType.startsWith("Vec<")) return "Vec::new()";
  if (baseRustType.startsWith("std::collections::HashMap<")) return "std::collections::HashMap::new()";
  if (baseRustType.startsWith("std::collections::HashSet<")) return "std::collections::HashSet::new()";
  return "Default::default()";
}

function exprHasNull(expr: JavaExpr | undefined): boolean {
  if (!expr) return false;
  switch (expr.kind) {
    case "literal":
      return expr.literalType === "null";
    case "binary":
      return exprHasNull(expr.left) || exprHasNull(expr.right);
    case "unary":
      return exprHasNull(expr.operand);
    case "call":
      return exprHasNull(expr.callee) || expr.args.some(exprHasNull);
    case "member":
      return exprHasNull(expr.object);
    case "assign":
      return exprHasNull(expr.target) || exprHasNull(expr.value);
    case "ternary":
      return exprHasNull(expr.condition) || exprHasNull(expr.thenExpr) || exprHasNull(expr.elseExpr);
    default:
      return false;
  }
}

export interface ProjectMethodMeta {
  rustName: string;
  throwsError: boolean;
  isMutating: boolean;
  returnType: string;
  paramTypes: string[];
}

export interface ProjectClassMeta {
  className: string;
  moduleName: string;
  modulePath?: string[];
  methods: Map<string, ProjectMethodMeta>;
  fields: Map<string, string>;
}

export type ProjectSymbolIndex = Map<string, ProjectClassMeta>;

function collectIdentNullChecksAndAssignments(
  stmts: JavaStmt[],
  nullCheckedOrAssigned: Set<string>,
  assignedFields: Set<string>,
  mutatedFields: Set<string>,
  fieldSet: Set<string>,
  paramNames: Set<string>,
  fieldBaseTypes?: Map<string, string>,
  projectIndex?: ProjectSymbolIndex
) {
  const walkExpr = (e?: JavaExpr) => {
    if (!e) return;
    if (e.kind === "binary" && (e.op === "==" || e.op === "!=")) {
      const checkSide = (side: JavaExpr, other: JavaExpr) => {
        if (other.kind === "literal" && other.literalType === "null") {
          if (side.kind === "ident") nullCheckedOrAssigned.add(side.name);
          if (side.kind === "member" && side.object.kind === "this") nullCheckedOrAssigned.add(side.property);
        }
      };
      checkSide(e.left, e.right);
      checkSide(e.right, e.left);
    }
    if (e.kind === "assign") {
      if (e.target.kind === "member" && e.target.object.kind === "this") {
        assignedFields.add(e.target.property);
        if (e.value.kind === "literal" && e.value.literalType === "null") {
          nullCheckedOrAssigned.add(e.target.property);
        }
      } else if (e.target.kind === "ident" && fieldSet.has(e.target.name) && !paramNames.has(e.target.name)) {
        assignedFields.add(e.target.name);
        if (e.value.kind === "literal" && e.value.literalType === "null") {
          nullCheckedOrAssigned.add(e.target.name);
        }
      }
      walkExpr(e.target);
      walkExpr(e.value);
      return;
    }
    if (e.kind === "unary" && (e.op === "++" || e.op === "--")) {
      if (e.operand.kind === "member" && e.operand.object.kind === "this") assignedFields.add(e.operand.property);
      if (e.operand.kind === "ident" && fieldSet.has(e.operand.name)) assignedFields.add(e.operand.name);
    }
    if (e.kind === "call" && e.callee.kind === "member") {
      const obj = e.callee.object;
      const targetPropName =
        obj.kind === "member" && obj.object.kind === "this"
          ? obj.property
          : obj.kind === "ident" && fieldSet.has(obj.name) && !paramNames.has(obj.name)
          ? obj.name
          : null;

      let isMutCall = MUTATING_METHODS.has(e.callee.property);
      if (!isMutCall && targetPropName && fieldBaseTypes && projectIndex) {
        const fType = fieldBaseTypes.get(targetPropName);
        const clsMeta = fType ? projectIndex.get(fType) : undefined;
        const mMeta = clsMeta?.methods.get(e.callee.property);
        if (mMeta?.isMutating) {
          isMutCall = true;
        }
      }

      if (isMutCall && targetPropName) {
        mutatedFields.add(targetPropName);
      }
      walkExpr(e.callee);
      e.args.forEach(walkExpr);
      return;
    }
    switch (e.kind) {
      case "binary":
        walkExpr(e.left);
        walkExpr(e.right);
        break;
      case "unary":
        walkExpr(e.operand);
        break;
      case "member":
        walkExpr(e.object);
        break;
      case "index":
        walkExpr(e.object);
        walkExpr(e.index);
        break;
      case "call":
        walkExpr(e.callee);
        e.args.forEach(walkExpr);
        break;
      case "new":
        e.args.forEach(walkExpr);
        break;
      case "cast":
        walkExpr(e.expr);
        break;
      case "ternary":
        walkExpr(e.condition);
        walkExpr(e.thenExpr);
        walkExpr(e.elseExpr);
        break;
    }
  };

  for (const s of stmts) {
    switch (s.kind) {
      case "block":
        collectIdentNullChecksAndAssignments(s.statements, nullCheckedOrAssigned, assignedFields, mutatedFields, fieldSet, paramNames, fieldBaseTypes, projectIndex);
        break;
      case "var_decl":
        walkExpr(s.initializer);
        break;
      case "return":
        walkExpr(s.value);
        break;
      case "throw":
        walkExpr(s.expr);
        break;
      case "if":
        walkExpr(s.condition);
        collectIdentNullChecksAndAssignments([s.thenBranch], nullCheckedOrAssigned, assignedFields, mutatedFields, fieldSet, paramNames, fieldBaseTypes, projectIndex);
        if (s.elseBranch) collectIdentNullChecksAndAssignments([s.elseBranch], nullCheckedOrAssigned, assignedFields, mutatedFields, fieldSet, paramNames, fieldBaseTypes, projectIndex);
        break;
      case "for_each":
        walkExpr(s.iterable);
        collectIdentNullChecksAndAssignments([s.body], nullCheckedOrAssigned, assignedFields, mutatedFields, fieldSet, paramNames, fieldBaseTypes, projectIndex);
        break;
      case "for_range":
        if (s.init) collectIdentNullChecksAndAssignments([s.init], nullCheckedOrAssigned, assignedFields, mutatedFields, fieldSet, paramNames, fieldBaseTypes, projectIndex);
        walkExpr(s.condition);
        walkExpr(s.update);
        collectIdentNullChecksAndAssignments([s.body], nullCheckedOrAssigned, assignedFields, mutatedFields, fieldSet, paramNames, fieldBaseTypes, projectIndex);
        break;
      case "while":
        walkExpr(s.condition);
        collectIdentNullChecksAndAssignments([s.body], nullCheckedOrAssigned, assignedFields, mutatedFields, fieldSet, paramNames, fieldBaseTypes, projectIndex);
        break;
      case "try":
        collectIdentNullChecksAndAssignments([s.tryBlock], nullCheckedOrAssigned, assignedFields, mutatedFields, fieldSet, paramNames, fieldBaseTypes, projectIndex);
        s.catches.forEach((c) => collectIdentNullChecksAndAssignments([c.body], nullCheckedOrAssigned, assignedFields, mutatedFields, fieldSet, paramNames, fieldBaseTypes, projectIndex));
        if (s.finallyBlock) collectIdentNullChecksAndAssignments([s.finallyBlock], nullCheckedOrAssigned, assignedFields, mutatedFields, fieldSet, paramNames, fieldBaseTypes, projectIndex);
        break;
      case "expr":
        walkExpr(s.expr);
        break;
    }
  }
}

function exprUsesParamMove(expr: JavaExpr | undefined, paramName: string, inStoreContext = false): boolean {
  if (!expr) return false;
  switch (expr.kind) {
    case "ident":
      return inStoreContext && expr.name === paramName;
    case "assign":
      return exprUsesParamMove(expr.value, paramName, true);
    case "call": {
      if (expr.callee.kind === "member" && MUTATING_METHODS.has(expr.callee.property)) {
        return expr.args.some((a) => exprUsesParamMove(a, paramName, true));
      }
      return expr.args.some((a) => exprUsesParamMove(a, paramName, false));
    }
    case "new":
      return expr.args.some((a) => exprUsesParamMove(a, paramName, true));
    case "binary":
      return exprUsesParamMove(expr.left, paramName, false) || exprUsesParamMove(expr.right, paramName, false);
    default:
      return false;
  }
}

function stmtUsesParamMove(stmts: JavaStmt[], paramName: string): boolean {
  for (const s of stmts) {
    if (s.kind === "block" && stmtUsesParamMove(s.statements, paramName)) return true;
    if (s.kind === "var_decl" && exprUsesParamMove(s.initializer, paramName, false)) return true;
    if (s.kind === "expr" && exprUsesParamMove(s.expr, paramName, false)) return true;
    if (s.kind === "return" && s.value?.kind === "ident" && s.value.name === paramName) return true;
    if (s.kind === "if") {
      if (stmtUsesParamMove([s.thenBranch], paramName)) return true;
      if (s.elseBranch && stmtUsesParamMove([s.elseBranch], paramName)) return true;
    }
    if (s.kind === "for_each" && stmtUsesParamMove([s.body], paramName)) return true;
    if (s.kind === "for_range" && stmtUsesParamMove([s.body], paramName)) return true;
    if (s.kind === "while" && stmtUsesParamMove([s.body], paramName)) return true;
  }
  return false;
}

interface LowerEnv {
  fieldMap: Map<string, RustFieldIR>;
  methodMap: Map<string, string>;
  localTypes: Map<string, { rustType: string; isNullable: boolean; isBorrowedStr?: boolean }>;
  localVars: Map<string, string>;
  digestVars: Map<string, { algExpr: string }>;
  diagnostics: TranspileDiagnostic[];
  requiredCrates: Map<string, CrateDependency>;
  throwsError: boolean;
  returnType: string;
  projectIndex?: ProjectSymbolIndex;
}

function addCrate(env: LowerEnv, dep: CrateDependency) {
  if (!env.requiredCrates.has(dep.name)) {
    env.requiredCrates.set(dep.name, dep);
  }
}

function resolveExprProjectType(expr: JavaExpr, env: LowerEnv): string | undefined {
  if (expr.kind === "this") return undefined;
  if (expr.kind === "ident") {
    if (env.localTypes.has(expr.name)) return env.localTypes.get(expr.name)!.rustType;
    if (env.fieldMap.has(expr.name)) return env.fieldMap.get(expr.name)!.baseType;
  }
  if (expr.kind === "member" && expr.object.kind === "this") {
    return env.fieldMap.get(expr.property)?.baseType;
  }
  return undefined;
}

function resolveCallProjectMeta(obj: JavaExpr, method: string, env: LowerEnv): ProjectMethodMeta | undefined {
  if (!env.projectIndex) return undefined;
  const rawType = resolveExprProjectType(obj, env);
  if (!rawType) return undefined;
  const cleanType = rawType.replace(/^Option<(.+)>$/, "$1");
  return env.projectIndex.get(cleanType)?.methods.get(method);
}

function asBorrowedStrArg(expr: JavaExpr, env: LowerEnv): string {
  const lowered = lowerExpr(expr, env);
  if (expr.kind === "literal" && expr.literalType === "string") return lowered;
  const t = inferExprRustType(expr, env);
  if (t.isBorrowedStr || t.rustType === "&str") return lowered;
  if (lowered.startsWith("&")) return lowered;
  return `&${lowered}`;
}

function asOwnedStringArg(expr: JavaExpr, env: LowerEnv): string {
  const lowered = lowerExpr(expr, env);
  if (expr.kind === "literal" && expr.literalType === "string") return `${lowered}.to_string()`;
  const t = inferExprRustType(expr, env);
  if (t.isBorrowedStr || t.rustType === "&str") return `${lowered}.to_string()`;
  if (
    t.rustType === "String" &&
    !lowered.endsWith(".to_string()") &&
    !lowered.startsWith("format!(") &&
    !lowered.startsWith("String::from(") &&
    !lowered.endsWith("::new()")
  ) {
    return `${lowered}.clone()`;
  }
  return lowered;
}

function inferExprRustType(expr: JavaExpr, env: LowerEnv): { rustType: string; isNullable: boolean; isBorrowedStr?: boolean } {
  if (expr.kind === "literal") {
    if (expr.literalType === "float") return { rustType: "f64", isNullable: false };
    if (expr.literalType === "int") return { rustType: "i32", isNullable: false };
    if (expr.literalType === "bool") return { rustType: "bool", isNullable: false };
    if (expr.literalType === "string") return { rustType: "String", isNullable: false };
    if (expr.literalType === "char") return { rustType: "char", isNullable: false };
    if (expr.literalType === "null") return { rustType: "Option<_>", isNullable: true };
  }
  if (expr.kind === "ident") {
    if (env.localTypes.has(expr.name)) return env.localTypes.get(expr.name)!;
    if (env.fieldMap.has(expr.name)) {
      const f = env.fieldMap.get(expr.name)!;
      return { rustType: f.rustType, isNullable: f.isNullable };
    }
  }
  if (expr.kind === "member" && expr.object.kind === "this") {
    const f = env.fieldMap.get(expr.property);
    if (f) return { rustType: f.rustType, isNullable: f.isNullable };
  }
  if (expr.kind === "new") {
    return {
      rustType: mapJavaTypeRef({
        name: expr.className,
        generics: expr.generics,
        arrayDims: expr.isArray ? 1 : 0,
        raw: expr.className,
      }),
      isNullable: false,
    };
  }
  if (expr.kind === "call" && expr.callee.kind === "member") {
    const m = expr.callee.property;
    const obj = expr.callee.object;
    if (obj.kind === "ident" && obj.name === "String" && m === "format") {
      return { rustType: "String", isNullable: false };
    }
    if (obj.kind === "ident" && obj.name === "System" && m === "getSecurityManager") {
      return { rustType: "Option<()>", isNullable: true };
    }
    if (m === "toGMTString" || m === "toUTCString" || m === "toLocaleString" || m === "toString" || m === "digest") {
      return { rustType: "String", isNullable: false };
    }
    if (m === "length" || m === "size") {
      return { rustType: "usize", isNullable: false };
    }
    if (m === "isEmpty" || m === "containsKey") {
      return { rustType: "bool", isNullable: false };
    }
    if (m === "orElse" && expr.args[0]) {
      return inferExprRustType(expr.args[0], env);
    }
    const meta = resolveCallProjectMeta(obj, m, env);
    if (meta) {
      const cleanRet = meta.returnType.replace(/^Result<(.+),\s*String>$/, "$1");
      return {
        rustType: cleanRet,
        isNullable: cleanRet.startsWith("Option<"),
        isBorrowedStr: cleanRet === "&str",
      };
    }
  }
  if (expr.kind === "binary") {
    if (["==", "!=", "<", "<=", ">", ">=", "&&", "||"].includes(expr.op)) {
      return { rustType: "bool", isNullable: false };
    }
    const lt = inferExprRustType(expr.left, env);
    const rt = inferExprRustType(expr.right, env);
    if (expr.op === "+" && (lt.rustType === "String" || rt.rustType === "String" || lt.isBorrowedStr || rt.isBorrowedStr)) {
      return { rustType: "String", isNullable: false };
    }
    if (lt.rustType === "f64" || rt.rustType === "f64") return { rustType: "f64", isNullable: false };
    if (lt.rustType === "f32" || rt.rustType === "f32") return { rustType: "f32", isNullable: false };
    if (lt.rustType === "i64" || rt.rustType === "i64") return { rustType: "i64", isNullable: false };
    return lt;
  }
  if (expr.kind === "cast") {
    return { rustType: mapJavaTypeRef(expr.targetType), isNullable: false };
  }
  return { rustType: "serde_json::Value", isNullable: false };
}

function flattenStringConcat(expr: JavaExpr): JavaExpr[] {
  if (expr.kind === "binary" && expr.op === "+") {
    return [...flattenStringConcat(expr.left), ...flattenStringConcat(expr.right)];
  }
  return [expr];
}

function lowerExpr(expr: JavaExpr, env: LowerEnv, expectedType?: string): string {
  switch (expr.kind) {
    case "literal": {
      if (expr.literalType === "null") return "None";
      if (expr.literalType === "int" && (expectedType === "f64" || expectedType === "f32")) {
        return `${expr.value}.0`;
      }
      if (expr.literalType === "string") {
        if (expectedType === "String") return `${expr.value}.to_string()`;
        return expr.value;
      }
      return expr.value;
    }

    case "this":
      return "self";

    case "ident": {
      if (env.localVars.has(expr.name)) {
        return env.localVars.get(expr.name)!;
      }
      if (env.fieldMap.has(expr.name)) {
        return `self.${env.fieldMap.get(expr.name)!.name}`;
      }
      return toSnakeCase(expr.name);
    }

    case "member": {
      if (expr.object.kind === "this") {
        const f = env.fieldMap.get(expr.property);
        return `self.${f ? f.name : toSnakeCase(expr.property)}`;
      }
      const objStr = lowerExpr(expr.object, env);
      return `${objStr}.${toSnakeCase(expr.property)}`;
    }

    case "index": {
      const objStr = lowerExpr(expr.object, env);
      const idxStr = lowerExpr(expr.index, env);
      return `${objStr}[(${idxStr}) as usize]`;
    }

    case "cast": {
      const targetRust = mapJavaTypeRef(expr.targetType);
      const inner = lowerExpr(expr.expr, env);
      return `(${inner} as ${targetRust})`;
    }

    case "unary": {
      const inner = lowerExpr(expr.operand, env);
      if (expr.op === "++") return `${inner} += 1`;
      if (expr.op === "--") return `${inner} -= 1`;
      return `${expr.op}${inner}`;
    }

    case "ternary": {
      const cond = lowerExpr(expr.condition, env, "bool");
      const th = lowerExpr(expr.thenExpr, env, expectedType);
      const el = lowerExpr(expr.elseExpr, env, expectedType);
      return `if ${cond} { ${th} } else { ${el} }`;
    }

    case "assign": {
      const lhsInfo = inferExprRustType(expr.target, env);
      const lhs = lowerExpr(expr.target, env);
      const rhs = lowerExpr(expr.value, env, lhsInfo.rustType);
      if (lhsInfo.isNullable && expr.value.kind !== "literal" && !inferExprRustType(expr.value, env).isNullable) {
        return `${lhs} ${expr.op} Some(${rhs})`;
      }
      return `${lhs} ${expr.op} ${rhs}`;
    }

    case "binary": {
      // Null comparisons -> .is_some() / .is_none() (NEVER `true`/`false`!)
      if (expr.op === "!=" || expr.op === "==") {
        const isNotEq = expr.op === "!=";
        if (expr.right.kind === "literal" && expr.right.literalType === "null") {
          const leftStr = lowerExpr(expr.left, env);
          return `${leftStr}.${isNotEq ? "is_some" : "is_none"}()`;
        }
        if (expr.left.kind === "literal" && expr.left.literalType === "null") {
          const rightStr = lowerExpr(expr.right, env);
          return `${rightStr}.${isNotEq ? "is_some" : "is_none"}()`;
        }
      }

      const lt = inferExprRustType(expr.left, env);
      const rt = inferExprRustType(expr.right, env);

      // String concatenation with `+`
      if (
        expr.op === "+" &&
        (lt.rustType === "String" || rt.rustType === "String" || lt.isBorrowedStr || rt.isBorrowedStr)
      ) {
        const parts = flattenStringConcat(expr);
        const fmtChunks: string[] = [];
        const fmtArgs: string[] = [];
        for (const p of parts) {
          if (p.kind === "literal" && p.literalType === "string") {
            fmtChunks.push(p.value.slice(1, -1).replace(/\{/g, "{{").replace(/\}/g, "}}"));
          } else {
            fmtChunks.push("{}");
            const pt = inferExprRustType(p, env);
            const loweredArg = lowerExpr(p, env);
            if (pt.isNullable) {
              fmtArgs.push(`${loweredArg}.as_deref().unwrap_or("null")`);
            } else {
              fmtArgs.push(loweredArg);
            }
          }
        }
        return `format!("${fmtChunks.join("")}"${fmtArgs.length ? `, ${fmtArgs.join(", ")}` : ""})`;
      }

      // Numeric coercion across binary operators
      let coerceLeft: string | undefined;
      let coerceRight: string | undefined;
      if (lt.rustType === "f64" || lt.rustType === "f32") coerceRight = lt.rustType;
      if (rt.rustType === "f64" || rt.rustType === "f32") coerceLeft = rt.rustType;

      const lStr = lowerExpr(expr.left, env, coerceLeft);
      const rStr = lowerExpr(expr.right, env, coerceRight);
      return `${lStr} ${expr.op} ${rStr}`;
    }

    case "new": {
      if (expr.isArray) {
        const elemType = BASE_TYPE_MAP[expr.className] || expr.className;
        if (expr.arraySize) {
          const sz = lowerExpr(expr.arraySize, env);
          return `vec![${defaultExprForBaseType(elemType)}; (${sz}) as usize]`;
        }
        return "Vec::new()";
      }
      if (expr.className === "ArrayList" || expr.className === "Vector" || expr.className === "LinkedList") {
        return "Vec::new()";
      }
      if (expr.className === "HashMap" || expr.className === "Hashtable" || expr.className === "ConcurrentHashMap") {
        return "std::collections::HashMap::new()";
      }
      if (expr.className === "HashSet" || expr.className === "TreeSet") {
        return "std::collections::HashSet::new()";
      }
      if (expr.className === "StringBuffer" || expr.className === "StringBuilder") {
        if (expr.args.length === 1) {
          return `${lowerExpr(expr.args[0], env)}.to_string()`;
        }
        return "String::new()";
      }
      if (["Integer", "Long", "Double", "Float", "Boolean"].includes(expr.className) && expr.args.length === 1) {
        return lowerExpr(expr.args[0], env);
      }
      if (expr.className === "Date" && expr.args.length === 3) {
        const y = lowerExpr(expr.args[0], env);
        const m = lowerExpr(expr.args[1], env);
        const d = lowerExpr(expr.args[2], env);
        return `format!("{:04}-{:02}-{:02} 00:00:00 GMT", (${y}) + 1900, (${m}) + 1, ${d})`;
      }
      const argsStr = expr.args.map((a) => lowerExpr(a, env)).join(", ");
      return `${expr.className}::new(${argsStr})`;
    }

    case "call": {
      // Unqualified internal method call
      if (expr.callee.kind === "ident") {
        const rustM = env.methodMap.get(expr.callee.name) || toSnakeCase(expr.callee.name);
        const argsStr = expr.args.map((a) => lowerExpr(a, env)).join(", ");
        return `self.${rustM}(${argsStr})`;
      }

      if (expr.callee.kind === "member") {
        const method = expr.callee.property;
        const obj = expr.callee.object;

        // Static JDK helper calls
        if (obj.kind === "ident" && /^[A-Z]/.test(obj.name) && !env.localVars.has(obj.name) && !env.fieldMap.has(obj.name)) {
          const fullStatic = `${obj.name}.${method}`;

          if (fullStatic === "Math.round" && expr.args[0]) return `(${lowerExpr(expr.args[0], env)}).round()`;
          if (fullStatic === "Math.abs" && expr.args[0]) return `(${lowerExpr(expr.args[0], env)}).abs()`;
          if (fullStatic === "Math.max" && expr.args.length >= 2) return `(${lowerExpr(expr.args[0], env)}).max(${lowerExpr(expr.args[1], env)})`;
          if (fullStatic === "Math.min" && expr.args.length >= 2) return `(${lowerExpr(expr.args[0], env)}).min(${lowerExpr(expr.args[1], env)})`;
          if (fullStatic === "Optional.ofNullable" && expr.args[0]) return lowerExpr(expr.args[0], env);
          if (fullStatic === "Optional.empty") return "None";
          if (fullStatic === "String.format") {
            if (expr.args[0] && expr.args[0].kind === "literal" && expr.args[0].literalType === "string") {
              const fmtLit = expr.args[0].value.slice(1, -1);
              if (fmtLit === "%02x" && expr.args[1]) {
                return `format!("{:02x}", ${lowerExpr(expr.args[1], env)})`;
              }
              const rustFmt = fmtLit.replace(/%[sd]/g, "{}").replace(/%02x/g, "{:02x}");
              const restArgs = expr.args.slice(1).map((a) => lowerExpr(a, env)).join(", ");
              return `format!("${rustFmt}"${restArgs ? `, ${restArgs}` : ""})`;
            }
          }
          if (fullStatic === "Arrays.asList" || fullStatic === "List.of") {
            return `vec![${expr.args.map((a) => lowerExpr(a, env)).join(", ")}]`;
          }
          if (fullStatic === "System.getSecurityManager") {
            env.diagnostics.push({
              severity: "warning",
              code: "REMOVED_JDK_API",
              message: "System.getSecurityManager() was removed in modern JDKs; lowered to None::<()>.",
              line: expr.line,
              col: expr.col,
            });
            return "None::<()>";
          }

          // Unknown static Java stdlib API -> emit explicit diagnostic instead of fabricating code!
          if (!SUPPORTED_STATIC_CALLS.has(fullStatic)) {
            env.diagnostics.push({
              severity: "error",
              code: "UNSUPPORTED_STDLIB_API",
              message: `Unsupported Java API '${fullStatic}(...)' — no verified deterministic Rust lowering exists.`,
              line: expr.line,
              col: expr.col,
            });
            return `compile_error!("Unsupported Java API: ${fullStatic}")`;
          }
        }

        // System.out.println
        if (
          obj.kind === "member" &&
          obj.object.kind === "ident" &&
          obj.object.name === "System" &&
          (obj.property === "out" || obj.property === "err") &&
          method === "println"
        ) {
          const arg = expr.args[0] ? lowerExpr(expr.args[0], env) : '""';
          return `println!("{}", ${arg})`;
        }

        const objStr = lowerExpr(obj, env);

        if (method === "getBytes") return `${objStr}.as_bytes()`;
        if (method === "isEmpty") return `${objStr}.is_empty()`;
        if (method === "size" || method === "length") return `${objStr}.len()`;
        if (method === "toString" || method === "toGMTString" || method === "toUTCString" || method === "toLocaleString") {
          return objStr;
        }
        if (method === "orElse" && expr.args[0]) return `${objStr}.unwrap_or(${lowerExpr(expr.args[0], env)})`;
        if (method === "containsKey" && expr.args[0]) return `${objStr}.contains_key(${asBorrowedStrArg(expr.args[0], env)})`;
        if (method === "getOrDefault" && expr.args.length >= 2) {
          return `${objStr}.get(${asBorrowedStrArg(expr.args[0], env)}).cloned().unwrap_or(${lowerExpr(expr.args[1], env)})`;
        }
        if (method === "get" && expr.args[0]) {
          return `${objStr}.get(${asBorrowedStrArg(expr.args[0], env)}).cloned()`;
        }
        if (method === "add" && expr.args[0]) {
          return `${objStr}.push(${asOwnedStringArg(expr.args[0], env)})`;
        }
        if (method === "put" && expr.args.length >= 2) {
          return `${objStr}.insert(${asOwnedStringArg(expr.args[0], env)}, ${asOwnedStringArg(expr.args[1], env)})`;
        }
        if (method === "append" && expr.args[0]) {
          return `${objStr}.push_str(${asBorrowedStrArg(expr.args[0], env)})`;
        }

        const callMeta = resolveCallProjectMeta(obj, method, env);
        const adaptedArgs = expr.args.map((a, idx) => {
          const targetParamType = callMeta?.paramTypes[idx];
          const argLowered = lowerExpr(a, env, targetParamType);
          const argType = inferExprRustType(a, env);

          if (targetParamType === "serde_json::Value" && argType.rustType !== "serde_json::Value") {
            addCrate(env, { name: "serde_json", version: "1.0" });
            return `serde_json::json!(${argLowered})`;
          }
          if (targetParamType === "&str" && argType.rustType === "String" && !argLowered.startsWith("&")) {
            return `&${argLowered}`;
          }
          if (targetParamType === "String" && (argType.isBorrowedStr || argType.rustType === "&str")) {
            return `${argLowered}.to_string()`;
          }
          return argLowered;
        });

        const callExpr = `${objStr}.${callMeta?.rustName || toSnakeCase(method)}(${adaptedArgs.join(", ")})`;
        return callMeta?.throwsError && env.throwsError ? `${callExpr}?` : callExpr;
      }

      const calleeStr = lowerExpr(expr.callee, env);
      const argsStr = expr.args.map((a) => lowerExpr(a, env)).join(", ");
      return `${calleeStr}(${argsStr})`;
    }
  }
}

function stripOuterParens(expr: string): string {
  let s = expr.trim();
  while (s.startsWith("(") && s.endsWith(")")) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    let closesAtEnd = true;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\" && inString) {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
      if (depth === 0 && i < s.length - 1) {
        closesAtEnd = false;
        break;
      }
    }
    if (!closesAtEnd || depth !== 0) break;
    s = s.slice(1, -1).trim();
  }
  return s;
}

function lowerStatements(stmts: JavaStmt[], env: LowerEnv, indent = "        ", isMethodTopLevel = false): string[] {
  const lines: string[] = [];

  for (let idx = 0; idx < stmts.length; idx++) {
    const stmt = stmts[idx];
    const isLast = isMethodTopLevel && idx === stmts.length - 1;

    switch (stmt.kind) {
      case "block": {
        lines.push(...lowerStatements(stmt.statements, env, indent, false));
        break;
      }

      case "var_decl": {
        const rustVar = toSnakeCase(stmt.name);
        env.localVars.set(stmt.name, rustVar);

        // Pattern: MessageDigest md = MessageDigest.getInstance(algExpr);
        if (
          stmt.initializer?.kind === "call" &&
          stmt.initializer.callee.kind === "member" &&
          stmt.initializer.callee.object.kind === "ident" &&
          stmt.initializer.callee.object.name === "MessageDigest" &&
          stmt.initializer.callee.property === "getInstance"
        ) {
          const algExpr = stmt.initializer.args[0] ? lowerExpr(stmt.initializer.args[0], env) : '"MD5"';
          env.digestVars.set(stmt.name, { algExpr });
          // We defer emitting md-5 / sha2 computation directly to the `.digest(data)` site so borrow/algorithm stay clean!
          break;
        }

        // Pattern: byte[] bytes = md.digest(input.getBytes("UTF-8"));
        if (
          stmt.initializer?.kind === "call" &&
          stmt.initializer.callee.kind === "member" &&
          stmt.initializer.callee.object.kind === "ident" &&
          stmt.initializer.callee.property === "digest" &&
          env.digestVars.has(stmt.initializer.callee.object.name)
        ) {
          const meta = env.digestVars.get(stmt.initializer.callee.object.name)!;
          const dataExpr = stmt.initializer.args[0]
            ? lowerExpr(stmt.initializer.args[0], env)
            : '"" .as_bytes()';
          addCrate(env, { name: "md-5", version: "0.10" });
          env.localTypes.set(stmt.name, { rustType: "Vec<u8>", isNullable: false });

          const algMatchTarget = meta.algExpr.includes('"') ? meta.algExpr : `${meta.algExpr}.as_str()`;
          lines.push(`${indent}let ${rustVar}: Vec<u8> = match ${algMatchTarget} {`);
          lines.push(`${indent}    "MD5" | "md5" => {`);
          lines.push(`${indent}        use md5::{Digest, Md5};`);
          lines.push(`${indent}        let mut hasher = Md5::new();`);
          lines.push(`${indent}        hasher.update(${dataExpr});`);
          lines.push(`${indent}        hasher.finalize().to_vec()`);
          lines.push(`${indent}    }`);
          lines.push(`${indent}    other => return Err(format!("Unsupported digest algorithm: {}", other)),`);
          lines.push(`${indent}};`);
          break;
        }

        const declaredRustType = mapJavaTypeRef(stmt.javaType);
        const isNullInit = stmt.initializer?.kind === "literal" && stmt.initializer.literalType === "null";
        const isRef = !PRIMITIVE_JAVA_TYPES.has(stmt.javaType.name) && stmt.javaType.arrayDims === 0 && !COLLECTION_TYPES.has(stmt.javaType.name);
        const effectiveType =
          isNullInit && isRef && !declaredRustType.startsWith("Option<")
            ? `Option<${declaredRustType}>`
            : declaredRustType;

        env.localTypes.set(stmt.name, { rustType: effectiveType, isNullable: effectiveType.startsWith("Option<") });

        const isMut = stmt.initializer?.kind === "new" &&
          ["StringBuffer", "StringBuilder", "ArrayList", "Vector", "HashMap", "Hashtable", "HashSet"].includes(stmt.initializer.className);

        if (stmt.initializer) {
          const initStr = stripOuterParens(
            lowerExpr(stmt.initializer, env, effectiveType === "_" ? undefined : effectiveType)
          );
          if (effectiveType === "_") {
            lines.push(`${indent}let ${isMut ? "mut " : ""}${rustVar} = ${initStr};`);
          } else {
            lines.push(`${indent}let ${isMut ? "mut " : ""}${rustVar}: ${effectiveType} = ${initStr};`);
          }
        } else {
          lines.push(`${indent}let mut ${rustVar}: ${effectiveType} = ${defaultExprForBaseType(effectiveType)};`);
        }
        break;
      }

      case "return": {
        if (!stmt.value) {
          const expr = env.throwsError ? "Ok(())" : "";
          if (isLast && expr) lines.push(`${indent}${expr}`);
          else if (expr) lines.push(`${indent}return ${expr};`);
          else lines.push(`${indent}return;`);
          break;
        }

        // Check getter borrow rewrite: `return self.field` when returnType is `&str` or `Option<&str>`
        let lowered: string;
        if (env.returnType === "Option<&str>" || (env.returnType === "Result<Option<&str>, String>")) {
          const baseVal = lowerExpr(stmt.value, env);
          lowered = baseVal.includes(".as_deref()") ? baseVal : `${baseVal}.as_deref()`;
        } else if (env.returnType === "&str" || env.returnType === "Result<&str, String>") {
          const baseVal = lowerExpr(stmt.value, env);
          lowered = baseVal.startsWith("&") ? baseVal : `&${baseVal}`;
        } else {
          lowered = lowerExpr(stmt.value, env, env.returnType);
          if (
            !env.returnType.startsWith("Option<") &&
            !env.returnType.startsWith("Result<Option<") &&
            lowered.endsWith(".cloned()") &&
            lowered.includes(".get(")
          ) {
            lowered = `${lowered}.unwrap_or_default()`;
          }
        }

        const cleanLowered = stripOuterParens(lowered);
        const outExpr = env.throwsError ? `Ok(${cleanLowered})` : cleanLowered;
        if (isLast) {
          lines.push(`${indent}${outExpr}`);
        } else {
          lines.push(`${indent}return ${outExpr};`);
        }
        break;
      }

      case "throw": {
        const msg = lowerExpr(stmt.expr, env, "String");
        lines.push(`${indent}return Err(format!("{:?}", ${msg}));`);
        break;
      }

      case "if": {
        const cond = lowerExpr(stmt.condition, env, "bool");
        lines.push(`${indent}if ${cond} {`);
        const thenStmts = stmt.thenBranch.kind === "block" ? stmt.thenBranch.statements : [stmt.thenBranch];
        lines.push(...lowerStatements(thenStmts, env, indent + "    ", false));
        if (stmt.elseBranch) {
          if (stmt.elseBranch.kind === "if") {
            const elseLines = lowerStatements([stmt.elseBranch], env, indent, false);
            if (elseLines.length > 0) {
              elseLines[0] = `${indent}} else ${elseLines[0].trimStart()}`;
              lines.push(...elseLines);
            }
          } else {
            lines.push(`${indent}} else {`);
            const elseStmts = stmt.elseBranch.kind === "block" ? stmt.elseBranch.statements : [stmt.elseBranch];
            lines.push(...lowerStatements(elseStmts, env, indent + "    ", false));
            lines.push(`${indent}}`);
          }
        } else {
          lines.push(`${indent}}`);
        }
        break;
      }

      case "for_each": {
        const itemVar = toSnakeCase(stmt.varName);
        env.localVars.set(stmt.varName, itemVar);
        env.localTypes.set(stmt.varName, { rustType: mapJavaTypeRef(stmt.varType), isNullable: false });
        const colStr = lowerExpr(stmt.iterable, env);
        lines.push(`${indent}for ${itemVar} in &${colStr} {`);
        const bodyStmts = stmt.body.kind === "block" ? stmt.body.statements : [stmt.body];
        lines.push(...lowerStatements(bodyStmts, env, indent + "    ", false));
        lines.push(`${indent}}`);
        break;
      }

      case "for_range": {
        if (stmt.init) {
          lines.push(...lowerStatements([stmt.init], env, indent, false));
        }
        const condStr = stmt.condition ? lowerExpr(stmt.condition, env, "bool") : "true";
        lines.push(`${indent}while ${condStr} {`);
        const bodyStmts = stmt.body.kind === "block" ? stmt.body.statements : [stmt.body];
        lines.push(...lowerStatements(bodyStmts, env, indent + "    ", false));
        if (stmt.update) {
          lines.push(`${indent}    ${lowerExpr(stmt.update, env)};`);
        }
        lines.push(`${indent}}`);
        break;
      }

      case "while": {
        const condStr = lowerExpr(stmt.condition, env, "bool");
        lines.push(`${indent}while ${condStr} {`);
        const bodyStmts = stmt.body.kind === "block" ? stmt.body.statements : [stmt.body];
        lines.push(...lowerStatements(bodyStmts, env, indent + "    ", false));
        lines.push(`${indent}}`);
        break;
      }

      case "try": {
        const tryStmts = stmt.tryBlock.kind === "block" ? stmt.tryBlock.statements : [stmt.tryBlock];
        lines.push(...lowerStatements(tryStmts, env, indent, false));
        if (stmt.finallyBlock) {
          const finallyStmts = stmt.finallyBlock.kind === "block" ? stmt.finallyBlock.statements : [stmt.finallyBlock];
          if (finallyStmts.length > 0) {
            lines.push(`${indent}// finally block`);
            lines.push(...lowerStatements(finallyStmts, env, indent, false));
          }
        }
        break;
      }

      case "break":
        lines.push(`${indent}break;`);
        break;

      case "continue":
        lines.push(`${indent}continue;`);
        break;

      case "expr": {
        // Handle super.finalize() / Object.finalize() JVM GC boilerplate cleanly
        if (
          stmt.expr.kind === "call" &&
          stmt.expr.callee.kind === "member" &&
          stmt.expr.callee.property === "finalize"
        ) {
          lines.push(`${indent}// JVM finalize() omitted — Rust uses Drop for deterministic cleanup`);
          break;
        }
        // Handle Thread.stop() hazard cleanly
        if (
          stmt.expr.kind === "call" &&
          stmt.expr.callee.kind === "member" &&
          stmt.expr.callee.property === "stop"
        ) {
          const obj = lowerExpr(stmt.expr.callee.object, env);
          lines.push(`${indent}// Thread.stop() removed in modern JDKs; cooperative shutdown hook needed`);
          lines.push(`${indent}let _ = &${obj};`);
          break;
        }
        // Make previously immutable StringBuffer/String vars mutable if mutated? Handled at var_decl.
        const exprStr = lowerExpr(stmt.expr, env);
        lines.push(`${indent}${exprStr};`);
        break;
      }
    }
  }

  if (isMethodTopLevel && env.throwsError && env.returnType === "()") {
    const hasTailOk = lines.some((l) => l.trim().startsWith("Ok(") || l.trim().startsWith("return Ok("));
    if (!hasTailOk) {
      lines.push(`${indent}Ok(())`);
    }
  }

  return lines;
}

function findReturnedExprs(stmts: JavaStmt[]): JavaExpr[] {
  const out: JavaExpr[] = [];
  for (const s of stmts) {
    if (s.kind === "return" && s.value) out.push(s.value);
    else if (s.kind === "block") out.push(...findReturnedExprs(s.statements));
    else if (s.kind === "if") {
      out.push(...findReturnedExprs([s.thenBranch]));
      if (s.elseBranch) out.push(...findReturnedExprs([s.elseBranch]));
    }
  }
  return out;
}

function lowerConstructor(
  ctor: JavaConstructorDecl,
  idx: number,
  fields: RustFieldIR[],
  fieldMap: Map<string, RustFieldIR>,
  methodMap: Map<string, string>,
  diagnostics: TranspileDiagnostic[],
  requiredCrates: Map<string, CrateDependency>
): RustFnIR {
  const localTypes = new Map<string, { rustType: string; isNullable: boolean }>();
  const localVars = new Map<string, string>();
  const params: RustParamIR[] = ctor.params.map((p) => {
    const rName = toSnakeCase(p.name);
    const matchingField = fieldMap.get(p.name);
    const baseType = mapJavaTypeRef(p.javaType);
    const isNullable = matchingField ? matchingField.isNullable : false;
    const rustType = isNullable && !baseType.startsWith("Option<") ? `Option<${baseType}>` : baseType;
    localVars.set(p.name, rName);
    localTypes.set(p.name, { rustType, isNullable });
    return {
      javaName: p.name,
      name: rName,
      rustType,
      isNullable,
      isBorrowedStr: false,
    };
  });

  // Check if constructor is purely `this.x = param;` or `x = param;` field assignments
  const directAssigns = new Map<string, string>();
  let isPureFieldInit = true;

  for (const s of ctor.body) {
    if (
      s.kind === "expr" &&
      s.expr.kind === "assign" &&
      s.expr.op === "=" &&
      ((s.expr.target.kind === "member" && s.expr.target.object.kind === "this") ||
        (s.expr.target.kind === "ident" && fieldMap.has(s.expr.target.name)))
    ) {
      const targetProp =
        s.expr.target.kind === "member" ? s.expr.target.property : (s.expr.target as any).name;
      const f = fieldMap.get(targetProp);
      if (f) {
        const valEnv: LowerEnv = {
          fieldMap,
          methodMap,
          localTypes,
          localVars,
          digestVars: new Map(),
          diagnostics,
          requiredCrates,
          throwsError: false,
          returnType: "Self",
        };
        const rhsStr = lowerExpr(s.expr.value, valEnv, f.baseType);
        const valType = inferExprRustType(s.expr.value, valEnv);
        if (f.isNullable && !valType.isNullable && s.expr.value.kind !== "literal") {
          directAssigns.set(f.name, `Some(${rhsStr})`);
        } else if (f.isNullable && s.expr.value.kind === "literal" && s.expr.value.literalType !== "null") {
          directAssigns.set(f.name, `Some(${rhsStr})`);
        } else {
          directAssigns.set(f.name, rhsStr);
        }
        continue;
      }
    }
    isPureFieldInit = false;
    break;
  }

  const bodyLines: string[] = [];
  if (isPureFieldInit) {
    bodyLines.push("        Self {");
    for (const f of fields) {
      if (directAssigns.has(f.name)) {
        const assigned = directAssigns.get(f.name)!;
        bodyLines.push(assigned === f.name ? `            ${f.name},` : `            ${f.name}: ${assigned},`);
      } else {
        bodyLines.push(`            ${f.name}: ${f.defaultExpr},`);
      }
    }
    bodyLines.push("        }");
  } else {
    bodyLines.push("        let mut instance = Self {");
    for (const f of fields) {
      bodyLines.push(`            ${f.name}: ${f.defaultExpr},`);
    }
    bodyLines.push("        };");
    const env: LowerEnv = {
      fieldMap: new Map(
        Array.from(fieldMap.entries()).map(([k, v]) => [k, { ...v, name: v.name }])
      ),
      methodMap,
      localTypes,
      localVars,
      digestVars: new Map(),
      diagnostics,
      requiredCrates,
      throwsError: false,
      returnType: "Self",
    };
    const lowered = lowerStatements(ctor.body, env, "        ", false);
    for (const line of lowered) {
      bodyLines.push(line.replace(/\bself\./g, "instance."));
    }
    bodyLines.push("        instance");
  }

  return {
    name: idx === 0 ? "new" : `with_params_${idx + 1}`,
    isPub: ctor.visibility === "public" || ctor.visibility === "package",
    isAsync: false,
    isConstructor: true,
    receiver: "none",
    params,
    returnType: "Self",
    throwsError: false,
    bodyLines,
  };
}

function lowerMethod(
  m: JavaMethodDecl,
  fields: RustFieldIR[],
  fieldMap: Map<string, RustFieldIR>,
  methodMap: Map<string, string>,
  diagnostics: TranspileDiagnostic[],
  requiredCrates: Map<string, CrateDependency>,
  nullCheckedIdents: Set<string>,
  assignedFields: Set<string>,
  mutatedFields: Set<string>,
  projectIndex?: ProjectSymbolIndex
): RustFnIR {
  const paramNames = new Set(m.params.map((p) => p.name));
  const methodMutFields = new Set<string>();
  const methodAssignedFields = new Set<string>();
  const methodNullChecks = new Set<string>();
  const fieldBaseTypes = new Map(fields.map((f) => [f.javaName, f.baseType]));
  collectIdentNullChecksAndAssignments(
    m.body,
    methodNullChecks,
    methodAssignedFields,
    methodMutFields,
    new Set(fields.map((f) => f.javaName)),
    paramNames,
    fieldBaseTypes,
    projectIndex
  );
  void assignedFields;
  void mutatedFields;

  const isMutating = !m.isStatic && (methodAssignedFields.size > 0 || methodMutFields.size > 0);
  const receiver: RustFnIR["receiver"] = m.isStatic ? "none" : isMutating ? "mut_ref" : "ref";

  const localVars = new Map<string, string>();
  const localTypes = new Map<string, { rustType: string; isNullable: boolean; isBorrowedStr?: boolean }>();

  const params: RustParamIR[] = m.params.map((p) => {
    const rName = toSnakeCase(p.name);
    const baseType = mapJavaTypeRef(p.javaType);
    const isMoved = stmtUsesParamMove(m.body, p.name);
    const isNullChecked = methodNullChecks.has(p.name) || nullCheckedIdents.has(p.name);

    let finalParamType = baseType;
    let isBorrowedStr = false;
    if (baseType === "String" && !isMoved) {
      isBorrowedStr = true;
      finalParamType = isNullChecked ? "Option<&str>" : "&str";
    } else if (isNullChecked && !PRIMITIVE_JAVA_TYPES.has(p.javaType.name) && !baseType.startsWith("Option<")) {
      finalParamType = `Option<${baseType}>`;
    }

    localVars.set(p.name, rName);
    localTypes.set(p.name, { rustType: finalParamType, isNullable: finalParamType.startsWith("Option<"), isBorrowedStr });
    return {
      javaName: p.name,
      name: rName,
      rustType: finalParamType,
      isNullable: finalParamType.startsWith("Option<"),
      isBorrowedStr,
    };
  });

  // Determine return type — borrow &str / Option<&str> cleanly when returning a String field directly from &self!
  let baseReturnType = mapJavaTypeRef(m.returnType);
  const returns = findReturnedExprs(m.body);
  if (baseReturnType === "String" && receiver !== "none" && returns.length > 0) {
    const allDirectStringFields = returns.every((ret) => {
      if (ret.kind === "ident" && fieldMap.has(ret.name) && !localVars.has(ret.name)) {
        return fieldMap.get(ret.name)!.baseType === "String";
      }
      if (ret.kind === "member" && ret.object.kind === "this" && fieldMap.has(ret.property)) {
        return fieldMap.get(ret.property)!.baseType === "String";
      }
      return false;
    });

    if (allDirectStringFields) {
      const anyNullable = returns.some((ret) => {
        const fn = ret.kind === "ident" ? ret.name : (ret as any).property;
        return fieldMap.get(fn)?.isNullable;
      });
      baseReturnType = anyNullable ? "Option<&str>" : "&str";
    }
  }

  const throwsError = m.throwsTypes.length > 0;
  const env: LowerEnv = {
    fieldMap,
    methodMap,
    localTypes,
    localVars,
    digestVars: new Map(),
    diagnostics,
    requiredCrates,
    throwsError,
    returnType: baseReturnType,
    projectIndex,
  };

  const bodyLines = lowerStatements(m.body, env, "        ", true);

  // Extract HTTP route annotation if present
  let httpRoute: RustFnIR["httpRoute"] | undefined;
  for (const anno of m.annotations) {
    if (["GetMapping", "PostMapping", "PutMapping", "DeleteMapping", "RequestMapping"].includes(anno.name)) {
      const httpMethod: NonNullable<RustFnIR["httpRoute"]>["httpMethod"] =
        anno.name === "PostMapping"
          ? "post"
          : anno.name === "PutMapping"
          ? "put"
          : anno.name === "DeleteMapping"
          ? "delete"
          : "get";
      const subPath = (anno.namedArgs.value || anno.args[0] || "").trim();
      const normalizedSub = subPath ? (subPath.startsWith("/") ? subPath : `/${subPath}`) : "";
      httpRoute = { httpMethod, path: normalizedSub };
    }
  }

  return {
    name: methodMap.get(m.name) || toSnakeCase(m.name),
    isPub: m.visibility === "public" || m.visibility === "package",
    isAsync: Boolean(httpRoute),
    isConstructor: false,
    receiver,
    params,
    returnType: baseReturnType,
    throwsError,
    bodyLines,
    httpRoute,
  };
}

function lowerClass(
  cls: JavaClassDecl,
  diagnostics: TranspileDiagnostic[],
  requiredCrates: Map<string, CrateDependency>,
  projectIndex?: ProjectSymbolIndex
): RustStructIR {
  const fieldSet = new Set(cls.fields.map((f) => f.name));
  const nullCheckedOrAssigned = new Set<string>();
  const assignedFields = new Set<string>();
  const mutatedFields = new Set<string>();

  for (const c of cls.constructors) {
    const pNames = new Set(c.params.map((p) => p.name));
    collectIdentNullChecksAndAssignments(c.body, nullCheckedOrAssigned, assignedFields, mutatedFields, fieldSet, pNames);
  }
  for (const m of cls.methods) {
    const pNames = new Set(m.params.map((p) => p.name));
    collectIdentNullChecksAndAssignments(m.body, nullCheckedOrAssigned, assignedFields, mutatedFields, fieldSet, pNames);
  }

  const fieldMap = new Map<string, RustFieldIR>();
  const fields: RustFieldIR[] = cls.fields.map((f) => {
    const baseType = mapJavaTypeRef(f.javaType);
    const isPrimitiveOrCollection = PRIMITIVE_JAVA_TYPES.has(f.javaType.name) || f.javaType.arrayDims > 0 || COLLECTION_TYPES.has(f.javaType.name);
    const hasNonNullInit = Boolean(f.initializer) && !(f.initializer?.kind === "literal" && f.initializer.literalType === "null");

    // Reference types without an explicit non-null initializer, OR fields compared/assigned null -> Option<T>!
    const isNullable =
      !isPrimitiveOrCollection &&
      !baseType.startsWith("Option<") &&
      (!hasNonNullInit || nullCheckedOrAssigned.has(f.name) || exprHasNull(f.initializer));

    const rustType = isNullable ? `Option<${baseType}>` : baseType;
    const tempEnv: LowerEnv = {
      fieldMap: new Map(),
      methodMap: new Map(),
      localTypes: new Map(),
      localVars: new Map(),
      digestVars: new Map(),
      diagnostics,
      requiredCrates,
      throwsError: false,
      returnType: rustType,
    };

    let defaultExpr: string;
    if (hasNonNullInit && f.initializer) {
      const loweredInit = lowerExpr(f.initializer, tempEnv, baseType);
      defaultExpr = isNullable ? `Some(${loweredInit})` : loweredInit;
    } else if (isNullable) {
      defaultExpr = "None";
    } else {
      defaultExpr = defaultExprForBaseType(baseType);
    }

    const ir: RustFieldIR = {
      javaName: f.name,
      name: toSnakeCase(f.name),
      isPub: f.visibility === "public",
      isStatic: f.isStatic,
      baseType,
      isNullable,
      rustType,
      defaultExpr,
      hasExplicitInit: hasNonNullInit,
    };
    fieldMap.set(f.name, ir);
    return ir;
  });

  const methodMap = new Map<string, string>();
  for (const m of cls.methods) {
    methodMap.set(m.name, toSnakeCase(m.name));
  }

  const methods: RustFnIR[] = [];
  cls.constructors.forEach((ctor, idx) => {
    methods.push(lowerConstructor(ctor, idx, fields, fieldMap, methodMap, diagnostics, requiredCrates));
  });

  for (const m of cls.methods) {
    // Skip pure JVM GC boilerplate `finalize()` overrides that only call `super.finalize()`
    const isEmptyFinalize =
      m.name === "finalize" &&
      m.params.length === 0 &&
      m.body.every(
        (s) =>
          s.kind === "expr" &&
          s.expr.kind === "call" &&
          s.expr.callee.kind === "member" &&
          s.expr.callee.property === "finalize"
      );
    if (isEmptyFinalize) continue;

    const lowered = lowerMethod(
      m,
      fields,
      fieldMap,
      methodMap,
      diagnostics,
      requiredCrates,
      nullCheckedOrAssigned,
      assignedFields,
      mutatedFields,
      projectIndex
    );
    if (m.name === "finalize") {
      lowered.allowDeadCode = true;
    }
    methods.push(lowered);
  }

  const hasRestAnnotations =
    cls.annotations.some((a) => ["RestController", "Controller", "RequestMapping"].includes(a.name)) ||
    methods.some((m) => Boolean(m.httpRoute));
  const reqMap = cls.annotations.find((a) => a.name === "RequestMapping");
  const baseRoutePath = (reqMap?.namedArgs.value || reqMap?.args[0] || "").replace(/\/$/, "");

  return {
    name: cls.name,
    isPub: cls.visibility === "public" || cls.visibility === "package",
    fields,
    hasExplicitConstructor: cls.constructors.length > 0,
    hasRestAnnotations,
    baseRoutePath,
    methods,
  };
}

export function buildProjectSymbolIndex(
  entries: Array<{ moduleName: string; modulePath?: string[]; unit: JavaCompilationUnit }>
): ProjectSymbolIndex {
  const index: ProjectSymbolIndex = new Map();

  for (const { moduleName, modulePath, unit } of entries) {
    for (const cls of unit.classes) {
      const dummyDiags: TranspileDiagnostic[] = [];
      const dummyCrates = new Map<string, CrateDependency>();
      const st = lowerClass(cls, dummyDiags, dummyCrates);

      const methods = new Map<string, ProjectMethodMeta>();
      cls.methods.forEach((m, idx) => {
        const rustFn = st.methods[cls.constructors.length + idx];
        if (!rustFn) return;
        methods.set(m.name, {
          rustName: rustFn.name,
          throwsError: rustFn.throwsError,
          isMutating: rustFn.receiver === "mut_ref",
          returnType: rustFn.returnType,
          paramTypes: rustFn.params.map((p) => p.rustType),
        });
      });

      const fields = new Map<string, string>();
      for (const f of st.fields) {
        fields.set(f.javaName, f.baseType);
      }

      index.set(cls.name, {
        className: cls.name,
        moduleName,
        modulePath,
        methods,
        fields,
      });
    }
  }

  // Propagate transitive mutability across cross-module field calls (e.g. AuthService -> TokenStore -> SyncRegistry)
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (const { unit } of entries) {
      for (const cls of unit.classes) {
        const clsMeta = index.get(cls.name);
        if (!clsMeta) continue;
        const fieldSet = new Set(cls.fields.map((f) => f.name));
        for (const m of cls.methods) {
          const mMeta = clsMeta.methods.get(m.name);
          if (!mMeta || mMeta.isMutating) continue;
          const mutFields = new Set<string>();
          const assignFields = new Set<string>();
          const nullChecked = new Set<string>();
          collectIdentNullChecksAndAssignments(
            m.body,
            nullChecked,
            assignFields,
            mutFields,
            fieldSet,
            new Set(m.params.map((p) => p.name)),
            clsMeta.fields,
            index
          );
          if (assignFields.size > 0 || mutFields.size > 0) {
            mMeta.isMutating = true;
            changed = true;
          }
        }
      }
    }
    if (!changed) break;
  }

  return index;
}

export function lowerJavaToRustIR(
  unit: JavaCompilationUnit,
  fallbackModuleName = "Service",
  projectIndex?: ProjectSymbolIndex
): RustModuleIR {
  const diagnostics: TranspileDiagnostic[] = [...unit.diagnostics];
  const requiredCrates = new Map<string, CrateDependency>();

  const localImports: string[] = [];
  for (const imp of unit.imports) {
    if (!imp.startsWith("java.") && !imp.startsWith("javax.") && !imp.startsWith("org.springframework")) {
      const tail = imp.split(".").pop();
      if (tail && tail !== "*") localImports.push(tail);
    }
  }

  const structs: RustStructIR[] = unit.classes.map((cls) =>
    lowerClass(cls, diagnostics, requiredCrates, projectIndex)
  );

  // Prefix REST routes with baseRoutePath
  for (const st of structs) {
    for (const m of st.methods) {
      if (m.httpRoute) {
        m.httpRoute.path = `${st.baseRoutePath}${m.httpRoute.path}` || "/";
      }
    }
  }

  if (structs.length === 0) {
    structs.push({
      name: fallbackModuleName.replace(/[^A-Za-z0-9_]/g, "") || "Service",
      isPub: true,
      fields: [],
      hasExplicitConstructor: false,
      hasRestAnnotations: false,
      baseRoutePath: "",
      methods: [],
    });
  }

  const anyRest = structs.some((s) => s.hasRestAnnotations);
  if (anyRest) {
    addCrate(
      { requiredCrates } as any,
      { name: "axum", version: "0.7" }
    );
    addCrate(
      { requiredCrates } as any,
      { name: "tokio", version: "1.0", features: ["full"] }
    );
  }
  addCrate({ requiredCrates } as any, { name: "serde", version: "1.0", features: ["derive"] });

  const uses = ["use serde::{Deserialize, Serialize};"];
  if (projectIndex) {
    const ownClassNames = new Set(structs.map((s) => s.name));
    const referencedClasses = new Set<string>(localImports);
    for (const st of structs) {
      for (const f of st.fields) {
        const clean = f.baseType.replace(/^(?:Option|Vec)<(.+)>$/, "$1");
        if (projectIndex.has(clean)) referencedClasses.add(clean);
      }
      for (const m of st.methods) {
        const cleanRet = m.returnType.replace(/^(?:Option|Vec)<(.+)>$/, "$1");
        if (projectIndex.has(cleanRet)) referencedClasses.add(cleanRet);
        for (const p of m.params) {
          const cleanP = p.rustType.replace(/^(?:Option|Vec)<(.+)>$/, "$1");
          if (projectIndex.has(cleanP)) referencedClasses.add(cleanP);
        }
      }
    }
    for (const clsName of referencedClasses) {
      if (ownClassNames.has(clsName)) continue;
      const meta = projectIndex.get(clsName);
      if (meta) {
        const modAccessPath = meta.modulePath?.length ? meta.modulePath.join("::") : meta.moduleName;
        uses.push(`use crate::${modAccessPath}::${meta.className};`);
      }
    }
  }

  const usesSerdeJson = structs.some(
    (s) =>
      s.fields.some((f) => f.rustType.includes("serde_json")) ||
      s.methods.some(
        (m) =>
          m.returnType.includes("serde_json") ||
          m.params.some((p) => p.rustType.includes("serde_json")) ||
          m.bodyLines.some((l) => l.includes("serde_json"))
      )
  );
  if (usesSerdeJson) {
    addCrate({ requiredCrates } as any, { name: "serde_json", version: "1.0" });
  }

  if (anyRest) {
    const verbs = new Set<string>(["get"]);
    for (const st of structs) {
      for (const m of st.methods) {
        if (m.httpRoute) verbs.add(m.httpRoute.httpMethod);
      }
    }
    uses.push(
      `use axum::{extract::State, response::IntoResponse, routing::{${Array.from(verbs).join(", ")}}, Json, Router};`,
      "use std::sync::Arc;",
      "use tokio::sync::RwLock;"
    );
  }

  return {
    packageComment: unit.packageName,
    localImports,
    uses,
    requiredCrates: Array.from(requiredCrates.values()),
    structs,
    diagnostics,
  };
}
