import { mapJavaType, transpileJavaToRust } from "../lib/deterministicTranspiler.js";

export const isJavaSourceCode = (code: string): boolean => {
  if (!code || code.trim().length === 0) return false;
  const javaPattern = /\b(class|interface|enum|record|public|private|protected|import\s+java|package|void|static\s+void\s+main|System\.out|@SpringBootApplication|@RestController|@Service|@Component|@Entity|@Table|@Id|@Column)\b/;
  return javaPattern.test(code);
};

export function mapJavaTypeToRust(rawType: string): string {
  return mapJavaType(rawType);
}

export const generateRustCodeFromJava = (javaCode: string, stepId?: string): string => {
  if (!javaCode || javaCode.trim().length === 0 || !isJavaSourceCode(javaCode)) {
    return "// ERROR: Invalid input. Please provide valid Java source code for migration.";
  }
  return transpileJavaToRust(javaCode, stepId || "Service");
};
