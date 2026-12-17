export type JavaVisibility = "public" | "private" | "protected" | "package";

export interface TranspileDiagnostic {
  severity: "error" | "warning";
  code: string;
  message: string;
  line: number;
  col: number;
}

export interface JavaTypeRef {
  name: string;
  generics: JavaTypeRef[];
  arrayDims: number;
  raw: string;
}

export interface JavaAnnotation {
  name: string;
  args: string[];
  namedArgs: Record<string, string>;
  line: number;
}

export type JavaExpr =
  | { kind: "literal"; literalType: "string" | "char" | "int" | "float" | "bool" | "null"; value: string; line: number; col: number }
  | { kind: "ident"; name: string; line: number; col: number }
  | { kind: "this"; line: number; col: number }
  | { kind: "member"; object: JavaExpr; property: string; line: number; col: number }
  | { kind: "index"; object: JavaExpr; index: JavaExpr; line: number; col: number }
  | { kind: "call"; callee: JavaExpr; args: JavaExpr[]; line: number; col: number }
  | { kind: "new"; className: string; generics: JavaTypeRef[]; args: JavaExpr[]; isArray: boolean; arraySize?: JavaExpr; line: number; col: number }
  | { kind: "cast"; targetType: JavaTypeRef; expr: JavaExpr; line: number; col: number }
  | { kind: "unary"; op: string; operand: JavaExpr; isPostfix: boolean; line: number; col: number }
  | { kind: "binary"; op: string; left: JavaExpr; right: JavaExpr; line: number; col: number }
  | { kind: "ternary"; condition: JavaExpr; thenExpr: JavaExpr; elseExpr: JavaExpr; line: number; col: number }
  | { kind: "assign"; op: string; target: JavaExpr; value: JavaExpr; line: number; col: number };

export type JavaStmt =
  | { kind: "block"; statements: JavaStmt[]; line: number }
  | { kind: "var_decl"; isFinal: boolean; javaType: JavaTypeRef; name: string; initializer?: JavaExpr; line: number }
  | { kind: "return"; value?: JavaExpr; line: number }
  | { kind: "if"; condition: JavaExpr; thenBranch: JavaStmt; elseBranch?: JavaStmt; line: number }
  | { kind: "for_each"; varType: JavaTypeRef; varName: string; iterable: JavaExpr; body: JavaStmt; line: number }
  | { kind: "for_range"; init?: JavaStmt; condition?: JavaExpr; update?: JavaExpr; body: JavaStmt; line: number }
  | { kind: "while"; condition: JavaExpr; body: JavaStmt; line: number }
  | { kind: "try"; tryBlock: JavaStmt; catches: Array<{ paramType: string; paramName: string; body: JavaStmt }>; finallyBlock?: JavaStmt; line: number }
  | { kind: "throw"; expr: JavaExpr; line: number }
  | { kind: "break"; line: number }
  | { kind: "continue"; line: number }
  | { kind: "expr"; expr: JavaExpr; line: number };

export interface JavaFieldDecl {
  visibility: JavaVisibility;
  isStatic: boolean;
  isFinal: boolean;
  javaType: JavaTypeRef;
  name: string;
  initializer?: JavaExpr;
  annotations: JavaAnnotation[];
  line: number;
}

export interface JavaParam {
  javaType: JavaTypeRef;
  name: string;
  annotations: JavaAnnotation[];
}

export interface JavaConstructorDecl {
  visibility: JavaVisibility;
  name: string;
  params: JavaParam[];
  throwsTypes: string[];
  body: JavaStmt[];
  line: number;
}

export interface JavaMethodDecl {
  visibility: JavaVisibility;
  isStatic: boolean;
  returnType: JavaTypeRef;
  name: string;
  params: JavaParam[];
  throwsTypes: string[];
  annotations: JavaAnnotation[];
  body: JavaStmt[];
  line: number;
}

export interface JavaClassDecl {
  kind: "class" | "interface" | "record" | "enum";
  visibility: JavaVisibility;
  name: string;
  annotations: JavaAnnotation[];
  fields: JavaFieldDecl[];
  constructors: JavaConstructorDecl[];
  methods: JavaMethodDecl[];
  line: number;
}

export interface JavaCompilationUnit {
  packageName?: string;
  imports: string[];
  classes: JavaClassDecl[];
  diagnostics: TranspileDiagnostic[];
}

// ── Typed Rust Intermediate Representation (IR) ───────────────────────────────

export interface CrateDependency {
  name: string;
  version: string;
  features?: string[];
}

export interface RustFieldIR {
  javaName: string;
  name: string;
  isPub: boolean;
  isStatic: boolean;
  baseType: string;
  isNullable: boolean;
  rustType: string;
  defaultExpr: string;
  hasExplicitInit: boolean;
}

export interface RustParamIR {
  javaName: string;
  name: string;
  rustType: string;
  isNullable: boolean;
  isBorrowedStr: boolean;
}

export interface RustFnIR {
  name: string;
  isPub: boolean;
  isAsync: boolean;
  isConstructor: boolean;
  receiver: "none" | "ref" | "mut_ref";
  params: RustParamIR[];
  returnType: string;
  throwsError: boolean;
  allowDeadCode?: boolean;
  bodyLines: string[];
  httpRoute?: {
    httpMethod: "get" | "post" | "put" | "delete";
    path: string;
  };
}

export interface RustStructIR {
  name: string;
  isPub: boolean;
  fields: RustFieldIR[];
  hasExplicitConstructor: boolean;
  hasRestAnnotations: boolean;
  baseRoutePath: string;
  methods: RustFnIR[];
}

export interface RustModuleIR {
  packageComment?: string;
  localImports: string[];
  uses: string[];
  requiredCrates: CrateDependency[];
  structs: RustStructIR[];
  diagnostics: TranspileDiagnostic[];
}
