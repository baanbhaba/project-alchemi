export interface DesktopToolchainStatus {
  available: boolean;
  cargoAvailable: boolean;
  version?: string;
  cargoVersion?: string;
  rustcVersion?: string;
  reason?: string;
}

export interface DesktopOpenFolderResult {
  canceled: boolean;
  folderPath?: string;
  folderName?: string;
  files?: Record<string, string>;
  javaFileCount?: number;
  totalFileCount?: number;
  projectType?: "maven" | "gradle" | "plain" | "unknown";
  combinedJavaCode?: string;
}

export interface DesktopExportRustResult {
  canceled: boolean;
  outputPath?: string;
  writtenFiles?: string[];
  error?: string;
}

export interface DesktopCargoDiagnostic {
  level: string;
  code?: string;
  message: string;
  file?: string;
  line?: number;
  rendered?: string;
}

export interface DesktopCargoTestCase {
  name: string;
  status: "ok" | "failed" | "ignored";
}

export interface DesktopCargoCheckResult {
  available: boolean;
  reason?: string;
  cargoVersion?: string;
  rustcVersion?: string;
  mode?: "check" | "test";
  success?: boolean;
  exitCode?: number;
  durationMs?: number;
  diagnostics?: DesktopCargoDiagnostic[];
  tests?: DesktopCargoTestCase[];
  stdout?: string;
  stderr?: string;
  error?: string;
}

export interface DesktopAiChatPayload {
  endpoint: string;
  apiKey?: string;
  model: string;
  messages: { role: string; content: string }[];
  temperature?: number;
  max_tokens?: number;
}

export interface DesktopAiChatResult {
  ok: boolean;
  status: number;
  statusText: string;
  body: string;
}

export interface AlchemiDesktopBridge {
  platform: string;
  electronVersion: string;
  openJavaFolder: () => Promise<DesktopOpenFolderResult>;
  exportRustProject: (payload: {
    projectName?: string;
    files: Record<string, string>;
  }) => Promise<DesktopExportRustResult>;
  checkRustCode: (payload: {
    files?: Record<string, string>;
    code?: string;
    cargoToml?: string;
    testCode?: string;
    mode?: "check" | "test";
    command?: string;
  }) => Promise<DesktopCargoCheckResult>;
  getToolchainStatus: () => Promise<DesktopToolchainStatus>;
  aiChat?: (payload: DesktopAiChatPayload) => Promise<DesktopAiChatResult>;
}

declare global {
  interface Window {
    alchemiDesktop?: AlchemiDesktopBridge;
    electronAPI?: {
      platform: string;
      version: string;
    };
  }
}
