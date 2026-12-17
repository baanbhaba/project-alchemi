export type TokenKind =
  | "keyword"
  | "ident"
  | "number"
  | "string"
  | "char"
  | "op"
  | "punct"
  | "eof";

export interface Token {
  kind: TokenKind;
  lexeme: string;
  line: number;
  col: number;
  isFloat?: boolean;
}

const KEYWORDS = new Set([
  "package",
  "import",
  "public",
  "private",
  "protected",
  "static",
  "final",
  "abstract",
  "synchronized",
  "class",
  "interface",
  "enum",
  "record",
  "extends",
  "implements",
  "void",
  "return",
  "if",
  "else",
  "for",
  "while",
  "do",
  "switch",
  "case",
  "default",
  "break",
  "continue",
  "new",
  "throws",
  "throw",
  "try",
  "catch",
  "finally",
  "true",
  "false",
  "null",
  "this",
  "super",
  "instanceof",
]);

const MULTI_OPS = [
  "&&",
  "||",
  "==",
  "!=",
  "<=",
  ">=",
  "++",
  "--",
  "+=",
  "-=",
  "*=",
  "/=",
  "->",
  "::",
];

const SINGLE_OPS = new Set([
  "+",
  "-",
  "*",
  "/",
  "%",
  "!",
  "<",
  ">",
  "=",
  "&",
  "|",
  "^",
  "?",
  ":",
  ".",
]);

const PUNCT = new Set(["{", "}", "(", ")", "[", "]", ";", ",", "@"]);

export function tokenizeJava(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  let col = 1;

  const advance = (count = 1) => {
    for (let k = 0; k < count && i < source.length; k++) {
      if (source[i] === "\n") {
        line++;
        col = 1;
      } else {
        col++;
      }
      i++;
    }
  };

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1] ?? "";

    // Whitespace
    if (/\s/.test(ch)) {
      advance(1);
      continue;
    }

    // Line comment
    if (ch === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") {
        advance(1);
      }
      continue;
    }

    // Block comment
    if (ch === "/" && next === "*") {
      advance(2);
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) {
        advance(1);
      }
      if (i < source.length) advance(2);
      continue;
    }

    const startLine = line;
    const startCol = col;

    // String literal
    if (ch === '"') {
      let lexeme = '"';
      advance(1);
      while (i < source.length && source[i] !== '"') {
        if (source[i] === "\\" && i + 1 < source.length) {
          lexeme += source[i] + source[i + 1];
          advance(2);
        } else {
          lexeme += source[i];
          advance(1);
        }
      }
      if (i < source.length && source[i] === '"') {
        lexeme += '"';
        advance(1);
      }
      tokens.push({ kind: "string", lexeme, line: startLine, col: startCol });
      continue;
    }

    // Char literal
    if (ch === "'") {
      let lexeme = "'";
      advance(1);
      while (i < source.length && source[i] !== "'") {
        if (source[i] === "\\" && i + 1 < source.length) {
          lexeme += source[i] + source[i + 1];
          advance(2);
        } else {
          lexeme += source[i];
          advance(1);
        }
      }
      if (i < source.length && source[i] === "'") {
        lexeme += "'";
        advance(1);
      }
      tokens.push({ kind: "char", lexeme, line: startLine, col: startCol });
      continue;
    }

    // Numeric literal
    if (/[0-9]/.test(ch)) {
      let raw = "";
      let isFloat = false;
      while (i < source.length && /[0-9_.]/.test(source[i])) {
        if (source[i] === ".") {
          if (isFloat || !/[0-9]/.test(source[i + 1] ?? "")) break;
          isFloat = true;
        }
        raw += source[i];
        advance(1);
      }
      // Optional integer/float suffix (L, f, d)
      if (i < source.length && /[lLfFdD]/.test(source[i])) {
        if (/[fFdD]/.test(source[i])) isFloat = true;
        advance(1);
      }
      tokens.push({
        kind: "number",
        lexeme: raw.replace(/_/g, ""),
        line: startLine,
        col: startCol,
        isFloat,
      });
      continue;
    }

    // Identifier / Keyword
    if (/[a-zA-Z_$]/.test(ch)) {
      let lexeme = "";
      while (i < source.length && /[a-zA-Z0-9_$]/.test(source[i])) {
        lexeme += source[i];
        advance(1);
      }
      tokens.push({
        kind: KEYWORDS.has(lexeme) ? "keyword" : "ident",
        lexeme,
        line: startLine,
        col: startCol,
      });
      continue;
    }

    // Multi-character operators
    const twoChar = source.slice(i, i + 2);
    if (MULTI_OPS.includes(twoChar)) {
      tokens.push({ kind: "op", lexeme: twoChar, line: startLine, col: startCol });
      advance(2);
      continue;
    }

    // Punctuation
    if (PUNCT.has(ch)) {
      tokens.push({ kind: "punct", lexeme: ch, line: startLine, col: startCol });
      advance(1);
      continue;
    }

    // Single-character operator
    if (SINGLE_OPS.has(ch)) {
      tokens.push({ kind: "op", lexeme: ch, line: startLine, col: startCol });
      advance(1);
      continue;
    }

    // Unknown character — advance cleanly
    tokens.push({ kind: "punct", lexeme: ch, line: startLine, col: startCol });
    advance(1);
  }

  tokens.push({ kind: "eof", lexeme: "", line, col });
  return tokens;
}
