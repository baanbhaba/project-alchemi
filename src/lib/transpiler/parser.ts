import type {
  JavaAnnotation,
  JavaClassDecl,
  JavaCompilationUnit,
  JavaConstructorDecl,
  JavaExpr,
  JavaFieldDecl,
  JavaMethodDecl,
  JavaParam,
  JavaStmt,
  JavaTypeRef,
  JavaVisibility,
  TranspileDiagnostic,
} from "./ast";
import { tokenizeJava, type Token } from "./lexer";

const PRIMITIVES = new Set([
  "int",
  "long",
  "double",
  "float",
  "boolean",
  "byte",
  "char",
  "short",
  "void",
]);

class JavaParser {
  private tokens: Token[];
  private pos = 0;
  public diagnostics: TranspileDiagnostic[] = [];

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private peek(offset = 0): Token {
    return this.tokens[this.pos + offset] ?? this.tokens[this.tokens.length - 1];
  }

  private advance(): Token {
    const t = this.peek();
    if (t.kind !== "eof") this.pos++;
    return t;
  }

  private check(lexeme: string, offset = 0): boolean {
    return this.peek(offset).lexeme === lexeme && this.peek(offset).kind !== "eof";
  }

  private match(lexeme: string): boolean {
    if (this.check(lexeme)) {
      this.advance();
      return true;
    }
    return false;
  }

  private error(code: string, message: string, token = this.peek()) {
    this.diagnostics.push({
      severity: "error",
      code,
      message,
      line: token.line,
      col: token.col,
    });
  }

  private expect(lexeme: string, code: string, msg: string): boolean {
    if (this.match(lexeme)) return true;
    this.error(code, `${msg} (got '${this.peek().lexeme || "EOF"}')`);
    return false;
  }

  private syncToStatementEnd() {
    while (this.peek().kind !== "eof") {
      if (this.match(";")) return;
      if (this.check("}")) return;
      this.advance();
    }
  }

  public parseUnit(): JavaCompilationUnit {
    let packageName: string | undefined;
    const imports: string[] = [];
    const classes: JavaClassDecl[] = [];

    while (this.peek().kind !== "eof") {
      if (this.check("package")) {
        this.advance();
        packageName = this.parseQualifiedName();
        this.match(";");
        continue;
      }

      if (this.check("import")) {
        this.advance();
        this.match("static");
        const imp = this.parseQualifiedName(true);
        imports.push(imp);
        this.match(";");
        continue;
      }

      const annotations = this.parseAnnotations();
      const modifiers = this.parseModifiers();

      if (this.check("class") || this.check("interface") || this.check("enum") || this.check("record")) {
        classes.push(this.parseClassDecl(annotations, modifiers));
      } else if (this.peek().kind !== "eof") {
        // Skip stray top-level token safely
        this.error("PARSE_TOP_LEVEL", `Unexpected token '${this.peek().lexeme}' at top level`);
        this.advance();
      }
    }

    return {
      packageName,
      imports,
      classes,
      diagnostics: this.diagnostics,
    };
  }

  private parseQualifiedName(allowWildcard = false): string {
    const parts: string[] = [];
    while (this.peek().kind === "ident" || (allowWildcard && this.check("*"))) {
      parts.push(this.advance().lexeme);
      if (!this.match(".")) break;
    }
    return parts.join(".");
  }

  private parseAnnotations(): JavaAnnotation[] {
    const list: JavaAnnotation[] = [];
    while (this.check("@")) {
      const atTok = this.advance();
      const nameTok = this.advance();
      const args: string[] = [];
      const namedArgs: Record<string, string> = {};

      if (this.match("(")) {
        let depth = 1;
        let currentKey = "";
        let currentVal = "";
        let hasEq = false;

        while (depth > 0 && this.peek().kind !== "eof") {
          const tok = this.advance();
          if (tok.lexeme === "(") depth++;
          else if (tok.lexeme === ")") {
            depth--;
            if (depth === 0) break;
          }
          if (tok.lexeme === "," && depth === 1) {
            if (hasEq) namedArgs[currentKey.trim()] = currentVal.trim();
            else if (currentVal.trim()) args.push(currentVal.trim());
            currentKey = "";
            currentVal = "";
            hasEq = false;
            continue;
          }
          if (tok.lexeme === "=" && depth === 1 && !hasEq) {
            hasEq = true;
            currentKey = currentVal;
            currentVal = "";
            continue;
          }
          const clean = tok.kind === "string" ? tok.lexeme.slice(1, -1) : tok.lexeme;
          currentVal += (currentVal && tok.lexeme !== "." ? " " : "") + clean;
        }
        if (hasEq && currentKey.trim()) namedArgs[currentKey.trim()] = currentVal.trim();
        else if (currentVal.trim()) args.push(currentVal.trim());
      }

      list.push({
        name: nameTok.lexeme,
        args,
        namedArgs,
        line: atTok.line,
      });
    }
    return list;
  }

  private parseModifiers(): { visibility: JavaVisibility; isStatic: boolean; isFinal: boolean } {
    let visibility: JavaVisibility = "package";
    let isStatic = false;
    let isFinal = false;

    while (true) {
      const lx = this.peek().lexeme;
      if (lx === "public" || lx === "private" || lx === "protected") {
        visibility = lx;
        this.advance();
      } else if (lx === "static") {
        isStatic = true;
        this.advance();
      } else if (lx === "final") {
        isFinal = true;
        this.advance();
      } else if (lx === "abstract" || lx === "synchronized") {
        this.advance();
      } else {
        break;
      }
    }

    return { visibility, isStatic, isFinal };
  }

  private parseClassDecl(
    annotations: JavaAnnotation[],
    modifiers: { visibility: JavaVisibility; isStatic: boolean; isFinal: boolean }
  ): JavaClassDecl {
    const kindTok = this.advance();
    const kind = (kindTok.lexeme as JavaClassDecl["kind"]) || "class";
    const nameTok = this.advance();
    const className = nameTok.lexeme || "Anonymous";

    // Optional record header (...)
    if (kind === "record" && this.check("(")) {
      let depth = 0;
      do {
        const t = this.advance();
        if (t.lexeme === "(") depth++;
        else if (t.lexeme === ")") depth--;
      } while (depth > 0 && this.peek().kind !== "eof");
    }

    // Optional generic class params <T>
    if (this.check("<")) {
      this.skipAngleBrackets();
    }

    // Optional extends / implements until `{`
    while (this.peek().kind !== "eof" && !this.check("{")) {
      this.advance();
    }

    const fields: JavaFieldDecl[] = [];
    const constructors: JavaConstructorDecl[] = [];
    const methods: JavaMethodDecl[] = [];

    if (this.match("{")) {
      while (this.peek().kind !== "eof" && !this.check("}")) {
        // Static initializer block { ... } or static { ... }
        if (this.check("{")) {
          this.parseBlock();
          continue;
        }

        const mAnnos = this.parseAnnotations();
        const mMods = this.parseModifiers();

        if (this.check("{")) {
          // static { ... }
          this.parseBlock();
          continue;
        }
        if (this.check("}")) break;

        // Constructor: ClassName(...)
        if (this.peek().lexeme === className && this.peek(1).lexeme === "(") {
          this.advance(); // ClassName
          const ctor = this.parseConstructorRest(mMods.visibility, className, nameTok.line);
          constructors.push(ctor);
          continue;
        }

        // Method generic prefix `<T>`
        if (this.check("<")) {
          this.skipAngleBrackets();
        }

        const typeRef = this.parseTypeRef();
        if (!typeRef) {
          this.error("PARSE_MEMBER", `Expected field or method declaration inside class '${className}'`);
          this.syncToStatementEnd();
          continue;
        }

        if (this.peek().kind !== "ident") {
          this.error("PARSE_MEMBER_NAME", `Expected identifier after type '${typeRef.raw}'`);
          this.syncToStatementEnd();
          continue;
        }

        const memberTok = this.advance();
        if (this.check("(")) {
          methods.push(
            this.parseMethodRest(mMods.visibility, mMods.isStatic, typeRef, memberTok.lexeme, memberTok.line, mAnnos)
          );
        } else {
          // Field (handle comma-separated or single initializer)
          let initializer: JavaExpr | undefined;
          if (this.match("=")) {
            initializer = this.parseExpression();
          }
          // Skip additional comma fields if any (`int a, b;`) cleanly
          while (this.match(",")) {
            const extraName = this.advance().lexeme;
            let extraInit: JavaExpr | undefined;
            if (this.match("=")) extraInit = this.parseExpression();
            fields.push({
              visibility: mMods.visibility,
              isStatic: mMods.isStatic,
              isFinal: mMods.isFinal,
              javaType: typeRef,
              name: extraName,
              initializer: extraInit,
              annotations: mAnnos,
              line: memberTok.line,
            });
          }
          this.match(";");
          fields.push({
            visibility: mMods.visibility,
            isStatic: mMods.isStatic,
            isFinal: mMods.isFinal,
            javaType: typeRef,
            name: memberTok.lexeme,
            initializer,
            annotations: mAnnos,
            line: memberTok.line,
          });
        }
      }
      this.expect("}", "PARSE_CLASS_CLOSE", `Expected '}' closing class '${className}'`);
    } else {
      this.error("PARSE_CLASS_BODY", `Expected '{' for class '${className}'`);
    }

    return {
      kind,
      visibility: modifiers.visibility,
      name: className,
      annotations,
      fields,
      constructors,
      methods,
      line: kindTok.line,
    };
  }

  private skipAngleBrackets() {
    let depth = 0;
    do {
      const t = this.advance();
      if (t.lexeme === "<") depth++;
      else if (t.lexeme === ">") depth--;
    } while (depth > 0 && this.peek().kind !== "eof");
  }

  private parseTypeRef(): JavaTypeRef | null {
    const first = this.peek();
    if (first.kind !== "ident" && !PRIMITIVES.has(first.lexeme)) {
      return null;
    }

    let name = this.advance().lexeme;
    while (this.check(".") && this.peek(1).kind === "ident") {
      this.advance();
      name += "." + this.advance().lexeme;
    }

    const generics: JavaTypeRef[] = [];
    if (this.match("<")) {
      if (!this.check(">")) {
        while (this.peek().kind !== "eof" && !this.check(">")) {
          if (this.check("?")) {
            const q = this.advance().lexeme;
            generics.push({ name: q, generics: [], arrayDims: 0, raw: q });
          } else {
            const g = this.parseTypeRef();
            if (g) generics.push(g);
            else break;
          }
          if (!this.match(",")) break;
        }
      }
      this.match(">");
    }

    let arrayDims = 0;
    while (this.check("[") && this.peek(1).lexeme === "]") {
      this.advance();
      this.advance();
      arrayDims++;
    }

    const genStr = generics.length > 0 ? `<${generics.map((g) => g.raw).join(", ")}>` : "";
    const arrStr = "[]".repeat(arrayDims);
    return {
      name,
      generics,
      arrayDims,
      raw: `${name}${genStr}${arrStr}`,
    };
  }

  private parseParams(): JavaParam[] {
    const params: JavaParam[] = [];
    this.expect("(", "PARSE_PARAMS", "Expected '(' for parameter list");
    while (!this.check(")") && this.peek().kind !== "eof") {
      const pAnnos = this.parseAnnotations();
      this.match("final");
      const pType = this.parseTypeRef();
      if (!pType) break;
      // Optional varargs `...`
      if (this.check(".") && this.peek(1).lexeme === "." && this.peek(2).lexeme === ".") {
        this.advance();
        this.advance();
        this.advance();
      }
      const pName = this.advance().lexeme;
      params.push({ javaType: pType, name: pName, annotations: pAnnos });
      if (!this.match(",")) break;
    }
    this.expect(")", "PARSE_PARAMS_CLOSE", "Expected ')' closing parameter list");
    return params;
  }

  private parseThrows(): string[] {
    const list: string[] = [];
    if (this.match("throws")) {
      while (this.peek().kind === "ident") {
        list.push(this.parseQualifiedName());
        if (!this.match(",")) break;
      }
    }
    return list;
  }

  private parseConstructorRest(visibility: JavaVisibility, name: string, line: number): JavaConstructorDecl {
    const params = this.parseParams();
    const throwsTypes = this.parseThrows();
    const body = this.check("{") ? this.parseBlock().statements : (this.match(";"), []);
    return { visibility, name, params, throwsTypes, body, line };
  }

  private parseMethodRest(
    visibility: JavaVisibility,
    isStatic: boolean,
    returnType: JavaTypeRef,
    name: string,
    line: number,
    annotations: JavaAnnotation[]
  ): JavaMethodDecl {
    const params = this.parseParams();
    const throwsTypes = this.parseThrows();
    const body = this.check("{") ? this.parseBlock().statements : (this.match(";"), []);
    return {
      visibility,
      isStatic,
      returnType,
      name,
      params,
      throwsTypes,
      annotations,
      body,
      line,
    };
  }

  private parseBlock(): { kind: "block"; statements: JavaStmt[]; line: number } {
    const open = this.advance();
    const statements: JavaStmt[] = [];
    while (this.peek().kind !== "eof" && !this.check("}")) {
      statements.push(this.parseStatement());
    }
    this.expect("}", "PARSE_BLOCK_CLOSE", "Expected '}' closing block");
    return { kind: "block", statements, line: open.line };
  }

  private looksLikeVarDecl(): boolean {
    let idx = 0;
    if (this.peek(idx).lexeme === "final") idx++;
    const t0 = this.peek(idx);
    if (PRIMITIVES.has(t0.lexeme)) {
      return true;
    }
    if (t0.kind !== "ident") return false;
    idx++;

    // Qualified type segments
    while (this.peek(idx).lexeme === "." && this.peek(idx + 1).kind === "ident") {
      idx += 2;
    }

    // Generics `<...>`
    if (this.peek(idx).lexeme === "<") {
      let depth = 0;
      do {
        const lx = this.peek(idx).lexeme;
        if (this.peek(idx).kind === "eof") return false;
        if (lx === "<") depth++;
        else if (lx === ">") depth--;
        idx++;
      } while (depth > 0);
    }

    // Array dims `[]`
    while (this.peek(idx).lexeme === "[" && this.peek(idx + 1).lexeme === "]") {
      idx += 2;
    }

    // Next token MUST be variable name identifier followed by `=`, `;`, `,`, or `:`
    const varName = this.peek(idx);
    const after = this.peek(idx + 1);
    return varName.kind === "ident" && ["=", ";", ",", ":"].includes(after.lexeme);
  }

  private parseStatement(): JavaStmt {
    const tok = this.peek();

    if (this.check("{")) {
      return this.parseBlock();
    }

    if (this.match("return")) {
      let value: JavaExpr | undefined;
      if (!this.check(";")) value = this.parseExpression();
      this.match(";");
      return { kind: "return", value, line: tok.line };
    }

    if (this.match("throw")) {
      const expr = this.parseExpression();
      this.match(";");
      return { kind: "throw", expr, line: tok.line };
    }

    if (this.match("break")) {
      this.match(";");
      return { kind: "break", line: tok.line };
    }

    if (this.match("continue")) {
      this.match(";");
      return { kind: "continue", line: tok.line };
    }

    if (this.match("if")) {
      this.expect("(", "PARSE_IF", "Expected '(' after if");
      const condition = this.parseExpression();
      this.expect(")", "PARSE_IF_CLOSE", "Expected ')' after if condition");
      const thenBranch = this.parseStatement();
      const elseBranch = this.match("else") ? this.parseStatement() : undefined;
      return { kind: "if", condition, thenBranch, elseBranch, line: tok.line };
    }

    if (this.match("while")) {
      this.expect("(", "PARSE_WHILE", "Expected '(' after while");
      const condition = this.parseExpression();
      this.expect(")", "PARSE_WHILE_CLOSE", "Expected ')' after while condition");
      const body = this.parseStatement();
      return { kind: "while", condition, body, line: tok.line };
    }

    if (this.match("for")) {
      this.expect("(", "PARSE_FOR", "Expected '(' after for");
      // Check enhanced for-loop `Type var : iterable`
      if (this.looksLikeVarDecl()) {
        const isFinal = this.match("final");
        const varType = this.parseTypeRef()!;
        const varName = this.advance().lexeme;
        if (this.match(":")) {
          const iterable = this.parseExpression();
          this.expect(")", "PARSE_FOREACH_CLOSE", "Expected ')' after for-each");
          const body = this.parseStatement();
          return { kind: "for_each", varType, varName, iterable, body, line: tok.line };
        }
        // Standard C-style `for (Type x = init; cond; update)`
        let initializer: JavaExpr | undefined;
        if (this.match("=")) initializer = this.parseExpression();
        this.match(";");
        const init: JavaStmt = { kind: "var_decl", isFinal, javaType: varType, name: varName, initializer, line: tok.line };
        const condition = !this.check(";") ? this.parseExpression() : undefined;
        this.match(";");
        const update = !this.check(")") ? this.parseExpression() : undefined;
        this.expect(")", "PARSE_FOR_CLOSE", "Expected ')' after for header");
        const body = this.parseStatement();
        return { kind: "for_range", init, condition, update, body, line: tok.line };
      }

      const init = !this.check(";") ? ({ kind: "expr", expr: this.parseExpression(), line: tok.line } as JavaStmt) : undefined;
      this.match(";");
      const condition = !this.check(";") ? this.parseExpression() : undefined;
      this.match(";");
      const update = !this.check(")") ? this.parseExpression() : undefined;
      this.expect(")", "PARSE_FOR_CLOSE", "Expected ')' after for header");
      const body = this.parseStatement();
      return { kind: "for_range", init, condition, update, body, line: tok.line };
    }

    if (this.match("try")) {
      const tryBlock = this.parseBlock();
      const catches: Array<{ paramType: string; paramName: string; body: JavaStmt }> = [];
      while (this.match("catch")) {
        this.expect("(", "PARSE_CATCH", "Expected '(' after catch");
        const cType = this.parseTypeRef()?.raw || "Exception";
        const cName = this.advance().lexeme;
        this.expect(")", "PARSE_CATCH_CLOSE", "Expected ')' after catch param");
        catches.push({ paramType: cType, paramName: cName, body: this.parseBlock() });
      }
      const finallyBlock = this.match("finally") ? this.parseBlock() : undefined;
      return { kind: "try", tryBlock, catches, finallyBlock, line: tok.line };
    }

    if (this.looksLikeVarDecl()) {
      const isFinal = this.match("final");
      const javaType = this.parseTypeRef()!;
      const name = this.advance().lexeme;
      let initializer: JavaExpr | undefined;
      if (this.match("=")) {
        initializer = this.parseExpression();
      }
      this.match(";");
      return { kind: "var_decl", isFinal, javaType, name, initializer, line: tok.line };
    }

    // Empty semicolon statement
    if (this.match(";")) {
      return { kind: "block", statements: [], line: tok.line };
    }

    const expr = this.parseExpression();
    this.match(";");
    return { kind: "expr", expr, line: tok.line };
  }

  private parseExpression(): JavaExpr {
    return this.parseAssign();
  }

  private parseAssign(): JavaExpr {
    const left = this.parseTernary();
    const opTok = this.peek();
    if (["=", "+=", "-=", "*=", "/="].includes(opTok.lexeme)) {
      this.advance();
      const right = this.parseAssign();
      return { kind: "assign", op: opTok.lexeme, target: left, value: right, line: opTok.line, col: opTok.col };
    }
    return left;
  }

  private parseTernary(): JavaExpr {
    const cond = this.parseOr();
    if (this.check("?")) {
      const tok = this.advance();
      const thenExpr = this.parseExpression();
      this.expect(":", "PARSE_TERNARY", "Expected ':' in ternary expression");
      const elseExpr = this.parseTernary();
      return { kind: "ternary", condition: cond, thenExpr, elseExpr, line: tok.line, col: tok.col };
    }
    return cond;
  }

  private parseOr(): JavaExpr {
    let expr = this.parseAnd();
    while (this.check("||")) {
      const tok = this.advance();
      expr = { kind: "binary", op: tok.lexeme, left: expr, right: this.parseAnd(), line: tok.line, col: tok.col };
    }
    return expr;
  }

  private parseAnd(): JavaExpr {
    let expr = this.parseEquality();
    while (this.check("&&")) {
      const tok = this.advance();
      expr = { kind: "binary", op: tok.lexeme, left: expr, right: this.parseEquality(), line: tok.line, col: tok.col };
    }
    return expr;
  }

  private parseEquality(): JavaExpr {
    let expr = this.parseRelational();
    while (this.check("==") || this.check("!=")) {
      const tok = this.advance();
      expr = { kind: "binary", op: tok.lexeme, left: expr, right: this.parseRelational(), line: tok.line, col: tok.col };
    }
    return expr;
  }

  private parseRelational(): JavaExpr {
    let expr = this.parseAdditive();
    while (["<", "<=", ">", ">=", "instanceof"].includes(this.peek().lexeme)) {
      const tok = this.advance();
      expr = { kind: "binary", op: tok.lexeme, left: expr, right: this.parseAdditive(), line: tok.line, col: tok.col };
    }
    return expr;
  }

  private parseAdditive(): JavaExpr {
    let expr = this.parseMultiplicative();
    while (this.check("+") || this.check("-")) {
      const tok = this.advance();
      expr = { kind: "binary", op: tok.lexeme, left: expr, right: this.parseMultiplicative(), line: tok.line, col: tok.col };
    }
    return expr;
  }

  private parseMultiplicative(): JavaExpr {
    let expr = this.parseUnary();
    while (this.check("*") || this.check("/") || this.check("%")) {
      const tok = this.advance();
      expr = { kind: "binary", op: tok.lexeme, left: expr, right: this.parseUnary(), line: tok.line, col: tok.col };
    }
    return expr;
  }

  private looksLikeCast(): boolean {
    if (!this.check("(")) return false;
    let idx = 1;
    const t1 = this.peek(idx);
    if (!PRIMITIVES.has(t1.lexeme) && t1.kind !== "ident") return false;
    idx++;
    while (this.peek(idx).lexeme === "[" && this.peek(idx + 1).lexeme === "]") {
      idx += 2;
    }
    if (this.peek(idx).lexeme !== ")") return false;
    const after = this.peek(idx + 1);
    return (
      after.kind === "ident" ||
      after.kind === "number" ||
      after.kind === "string" ||
      after.kind === "char" ||
      ["true", "false", "null", "this", "new", "(", "!", "-"].includes(after.lexeme)
    );
  }

  private parseUnary(): JavaExpr {
    if (this.looksLikeCast()) {
      const openTok = this.advance();
      const targetType = this.parseTypeRef()!;
      this.match(")");
      return { kind: "cast", targetType, expr: this.parseUnary(), line: openTok.line, col: openTok.col };
    }
    if (["!", "-", "+", "++", "--"].includes(this.peek().lexeme)) {
      const tok = this.advance();
      return { kind: "unary", op: tok.lexeme, operand: this.parseUnary(), isPostfix: false, line: tok.line, col: tok.col };
    }
    return this.parsePostfix();
  }

  private parsePostfix(): JavaExpr {
    let expr = this.parsePrimary();
    while (true) {
      if (this.match(".")) {
        const propTok = this.advance();
        expr = { kind: "member", object: expr, property: propTok.lexeme, line: propTok.line, col: propTok.col };
      } else if (this.check("(")) {
        const openTok = this.advance();
        const args: JavaExpr[] = [];
        while (!this.check(")") && this.peek().kind !== "eof") {
          args.push(this.parseExpression());
          if (!this.match(",")) break;
        }
        this.expect(")", "PARSE_CALL_CLOSE", "Expected ')' after call arguments");
        expr = { kind: "call", callee: expr, args, line: openTok.line, col: openTok.col };
      } else if (this.check("[")) {
        const openTok = this.advance();
        const index = this.parseExpression();
        this.expect("]", "PARSE_INDEX_CLOSE", "Expected ']' closing index");
        expr = { kind: "index", object: expr, index, line: openTok.line, col: openTok.col };
      } else if (this.check("++") || this.check("--")) {
        const opTok = this.advance();
        expr = { kind: "unary", op: opTok.lexeme, operand: expr, isPostfix: true, line: opTok.line, col: opTok.col };
      } else {
        break;
      }
    }
    return expr;
  }

  private parsePrimary(): JavaExpr {
    const tok = this.peek();

    if (tok.kind === "string") {
      this.advance();
      return { kind: "literal", literalType: "string", value: tok.lexeme, line: tok.line, col: tok.col };
    }
    if (tok.kind === "char") {
      this.advance();
      return { kind: "literal", literalType: "char", value: tok.lexeme, line: tok.line, col: tok.col };
    }
    if (tok.kind === "number") {
      this.advance();
      return {
        kind: "literal",
        literalType: tok.isFloat ? "float" : "int",
        value: tok.lexeme,
        line: tok.line,
        col: tok.col,
      };
    }
    if (tok.lexeme === "true" || tok.lexeme === "false") {
      this.advance();
      return { kind: "literal", literalType: "bool", value: tok.lexeme, line: tok.line, col: tok.col };
    }
    if (tok.lexeme === "null") {
      this.advance();
      return { kind: "literal", literalType: "null", value: "null", line: tok.line, col: tok.col };
    }
    if (tok.lexeme === "this") {
      this.advance();
      return { kind: "this", line: tok.line, col: tok.col };
    }
    if (this.match("new")) {
      const clsType = this.parseTypeRef();
      const className = clsType?.name || "Object";
      const generics = clsType?.generics || [];
      let isArray = false;
      let arraySize: JavaExpr | undefined;
      const args: JavaExpr[] = [];
      if (this.match("[")) {
        isArray = true;
        if (!this.check("]")) arraySize = this.parseExpression();
        this.expect("]", "PARSE_NEW_ARR", "Expected ']' closing array allocation");
      } else if (this.match("(")) {
        while (!this.check(")") && this.peek().kind !== "eof") {
          args.push(this.parseExpression());
          if (!this.match(",")) break;
        }
        this.expect(")", "PARSE_NEW_ARGS", "Expected ')' closing constructor arguments");
      }
      return { kind: "new", className, generics, args, isArray, arraySize, line: tok.line, col: tok.col };
    }
    if (this.match("(")) {
      const inner = this.parseExpression();
      this.expect(")", "PARSE_PAREN_CLOSE", "Expected ')'");
      return inner;
    }
    if (tok.kind === "ident" || tok.lexeme === "super" || PRIMITIVES.has(tok.lexeme)) {
      this.advance();
      return { kind: "ident", name: tok.lexeme, line: tok.line, col: tok.col };
    }

    this.error("PARSE_EXPR", `Unexpected token '${tok.lexeme || "EOF"}' in expression`, tok);
    this.advance();
    return { kind: "ident", name: "_invalid_expr", line: tok.line, col: tok.col };
  }
}

export function parseJavaSource(source: string): JavaCompilationUnit {
  const tokens = tokenizeJava(source);
  const parser = new JavaParser(tokens);
  return parser.parseUnit();
}
