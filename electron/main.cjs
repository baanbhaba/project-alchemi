const { app, BrowserWindow, ipcMain, dialog } = require("electron");
const path = require("path");
const fs = require("fs/promises");
const fsSync = require("fs");
const os = require("os");
const { execFile } = require("child_process");
const { promisify } = require("util");

const execFileAsync = promisify(execFile);

const IGNORED_DIRS = new Set([
  "target",
  "build",
  ".git",
  "node_modules",
  ".idea",
  ".gradle",
  "dist",
  "dist-desktop",
  "__MACOSX",
]);

const ALLOWED_EXTENSIONS = new Set([
  ".java",
  ".kt",
  ".xml",
  ".gradle",
  ".kts",
  ".properties",
  ".yml",
  ".yaml",
  ".json",
  ".md",
  ".txt",
  ".toml",
]);

const MAX_IMPORT_FILES = 1000;
const MAX_FILE_BYTES = 2 * 1024 * 1024;

function getAugmentedEnv() {
  const env = { ...process.env };
  const extraBins = [
    path.join(os.homedir(), ".cargo", "bin"),
    "/usr/local/cargo/bin",
  ];
  const currentPath = env.PATH || "";
  const parts = currentPath.split(path.delimiter).filter(Boolean);
  for (const binDir of extraBins) {
    if (!parts.includes(binDir) && fsSync.existsSync(binDir)) {
      parts.unshift(binDir);
    }
  }
  env.PATH = parts.join(path.delimiter);
  return env;
}

async function detectToolchain() {
  const env = getAugmentedEnv();
  try {
    const { stdout: cargoOut } = await execFileAsync("cargo", ["--version"], {
      env,
      timeout: 5000,
    });
    const { stdout: rustcOut } = await execFileAsync("rustc", ["--version"], {
      env,
      timeout: 5000,
    }).catch(() => ({ stdout: "" }));
    const cargoVersion = cargoOut.trim();
    const rustcVersion = rustcOut.trim();
    return {
      available: true,
      cargoAvailable: true,
      version: cargoVersion,
      cargoVersion,
      rustcVersion,
    };
  } catch {
    return {
      available: false,
      cargoAvailable: false,
      reason:
        "Rust toolchain not found — using built-in AST checker (install rustup for full typechecking)",
    };
  }
}

function parseSafeCargoArgs(rawCmd) {
  const trimmed = (rawCmd || "cargo check --tests").trim();
  if (!trimmed || /[;|&$`><\n\r]/.test(trimmed)) {
    return {
      ok: false,
      error: "Invalid command: shell operators are not allowed in Cargo runner.",
    };
  }
  const tokens = trimmed.split(/\s+/);
  const args = tokens[0] === "cargo" ? tokens.slice(1) : tokens;
  if (args.length === 0) {
    return {
      ok: false,
      error: "Specify a Cargo subcommand (e.g. cargo check, cargo test).",
    };
  }
  const sub = args[0];
  const allowedSubs = new Set(["check", "test", "build", "clippy", "run", "--version", "-V"]);
  if (!allowedSubs.has(sub)) {
    return {
      ok: false,
      error: `Subcommand '${sub}' is not allowed. Allowed: check, test, build, clippy, run, --version.`,
    };
  }
  const safeArgRegex = /^[A-Za-z0-9_.:/*=-]+$/;
  if (!args.every((a) => safeArgRegex.test(a))) {
    return { ok: false, error: "Command contains unsupported characters." };
  }
  return { ok: true, args, subcommand: sub };
}

function parseJsonDiagnostics(jsonOut) {
  const out = [];
  for (const rawLine of String(jsonOut || "").split("\n")) {
    if (!rawLine.trim().startsWith("{")) continue;
    try {
      const msg = JSON.parse(rawLine);
      if (msg.reason === "compiler-message" && msg.message) {
        const span = msg.message.spans?.[0];
        out.push({
          level: msg.message.level || "error",
          code: msg.message.code?.code,
          message: msg.message.message,
          file: span?.file_name,
          line: span?.line_start,
          rendered: msg.message.rendered,
        });
      }
    } catch {}
  }
  return out;
}

function parseTestLines(text) {
  const list = [];
  for (const line of String(text || "").split("\n")) {
    const m = line.match(/^test\s+([^\s]+)\s+\.\.\.\s+(ok|FAILED|ignored)/);
    if (m) {
      list.push({
        name: m[1],
        status: m[2] === "ok" ? "ok" : m[2] === "FAILED" ? "failed" : "ignored",
      });
    }
  }
  return list;
}

function normalizeRelativePath(relPath) {
  return String(relPath || "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .split("/")
    .filter((seg) => seg && seg !== "." && seg !== "..")
    .join("/");
}

async function collectRepoFiles(rootDir) {
  const files = {};
  let count = 0;

  async function walk(currentDir) {
    if (count >= MAX_IMPORT_FILES) return;
    const entries = await fs.readdir(currentDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (count >= MAX_IMPORT_FILES) break;
      if (entry.isSymbolicLink()) continue;

      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        await walk(fullPath);
      } else if (entry.isFile()) {
        if (entry.name === ".DS_Store") continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (!ALLOWED_EXTENSIONS.has(ext)) continue;

        const stat = await fs.stat(fullPath).catch(() => null);
        if (!stat || stat.size > MAX_FILE_BYTES) continue;

        const relPath = path.relative(rootDir, fullPath).split(path.sep).join("/");
        const content = await fs.readFile(fullPath, "utf-8").catch(() => null);
        if (content !== null) {
          files[relPath] = content;
          count++;
        }
      }
    }
  }

  await walk(rootDir);
  return files;
}

function registerIpcHandlers() {
  ipcMain.handle("alchemi:get-toolchain-status", async () => {
    return detectToolchain();
  });

  ipcMain.handle("alchemi:open-java-folder", async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) || BrowserWindow.getFocusedWindow();
    const result = await dialog.showOpenDialog(win, {
      title: "Select Local Java Repository Folder",
      properties: ["openDirectory"],
    });

    if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
      return { canceled: true };
    }

    const folderPath = result.filePaths[0];
    const files = await collectRepoFiles(folderPath);
    const paths = Object.keys(files).sort();
    const javaPaths = paths.filter((p) => p.endsWith(".java"));

    const projectType = paths.some((p) => p.endsWith("pom.xml"))
      ? "maven"
      : paths.some((p) => p.endsWith("build.gradle") || p.endsWith("build.gradle.kts"))
      ? "gradle"
      : javaPaths.length > 0
      ? "plain"
      : "unknown";

    const combinedJavaCode = javaPaths
      .map((p) => `// === File: ${p} ===\n${files[p]}`)
      .join("\n\n");

    return {
      canceled: false,
      folderPath,
      folderName: path.basename(folderPath),
      files,
      javaFileCount: javaPaths.length,
      totalFileCount: paths.length,
      projectType,
      combinedJavaCode,
    };
  });

  ipcMain.handle("alchemi:export-rust-project", async (event, payload = {}) => {
    const files = payload.files;
    if (!files || typeof files !== "object" || Object.keys(files).length === 0) {
      return { canceled: false, error: "No Rust crate files provided for export." };
    }

    const win = BrowserWindow.fromWebContents(event.sender) || BrowserWindow.getFocusedWindow();
    const result = await dialog.showOpenDialog(win, {
      title: "Select Destination Folder for Rust Crate",
      buttonLabel: "Save Crate Here",
      properties: ["openDirectory", "createDirectory"],
    });

    if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
      return { canceled: true };
    }

    const selectedDir = path.resolve(result.filePaths[0]);
    const writtenFiles = [];

    for (const [relPath, content] of Object.entries(files)) {
      const normalized = normalizeRelativePath(relPath);
      if (!normalized) continue;
      const fullPath = path.resolve(selectedDir, normalized);
      if (!fullPath.startsWith(selectedDir + path.sep)) {
        continue;
      }
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.writeFile(fullPath, String(content ?? ""), "utf-8");
      writtenFiles.push(normalized);
    }

    return {
      canceled: false,
      outputPath: selectedDir,
      writtenFiles,
    };
  });

  ipcMain.handle("alchemi:check-rust-code", async (_event, payload = {}) => {
    const toolchain = await detectToolchain();
    if (!toolchain.available) {
      return {
        available: false,
        reason: toolchain.reason,
      };
    }

    const parsedCmd = payload.command ? parseSafeCargoArgs(payload.command) : null;
    if (parsedCmd && !parsedCmd.ok) {
      return {
        available: true,
        success: false,
        exitCode: 1,
        error: parsedCmd.error,
        diagnostics: [],
        tests: [],
        stdout: "",
        stderr: parsedCmd.error,
      };
    }

    const isTestMode =
      payload.mode === "test" || parsedCmd?.subcommand === "test";
    const env = {
      ...getAugmentedEnv(),
      CARGO_TARGET_DIR: path.join(os.tmpdir(), "alchemi-cargo-target"),
    };

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "alchemi-cargo-"));
    const startedAt = Date.now();

    try {
      const defaultCargoToml =
        '[package]\nname = "alchemi_verify"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\nserde = { version = "1.0", features = ["derive"] }\nserde_json = "1.0"\n';
      const cargoToml = payload.cargoToml || defaultCargoToml;
      await fs.writeFile(path.join(tmpDir, "Cargo.toml"), cargoToml, "utf-8");

      const filesMap =
        payload.files && typeof payload.files === "object"
          ? { ...payload.files }
          : { "src/lib.rs": String(payload.code || "") };

      if (payload.testCode && typeof payload.testCode === "string" && payload.testCode.trim()) {
        const currentLib = filesMap["src/lib.rs"] ?? "";
        filesMap["src/lib.rs"] = `${currentLib}\n\n${payload.testCode}\n`;
      }

      for (const [relPath, content] of Object.entries(filesMap)) {
        const normalized = normalizeRelativePath(relPath);
        if (!normalized) continue;
        const fullPath = path.resolve(tmpDir, normalized);
        if (!fullPath.startsWith(tmpDir + path.sep)) continue;
        await fs.mkdir(path.dirname(fullPath), { recursive: true });
        await fs.writeFile(fullPath, String(content ?? ""), "utf-8");
      }

      let checkStdout = "";
      let checkStderr = "";
      let checkExitCode = 0;

      try {
        const r = await execFileAsync(
          "cargo",
          ["check", "--message-format=json", "--tests"],
          { cwd: tmpDir, env, timeout: 60000 }
        );
        checkStdout = r.stdout;
        checkStderr = r.stderr;
      } catch (e) {
        checkStdout = e.stdout || "";
        checkStderr = e.stderr || e.message || "";
        checkExitCode = typeof e.code === "number" ? e.code : 1;
      }

      const diagnostics = parseJsonDiagnostics(checkStdout);
      let cmdStdout = "";
      let cmdStderr = "";
      let exitCode = checkExitCode;
      let tests = [];

      if (parsedCmd && parsedCmd.subcommand !== "check") {
        if (checkExitCode === 0 || parsedCmd.subcommand !== "test") {
          try {
            const tr = await execFileAsync("cargo", parsedCmd.args, {
              cwd: tmpDir,
              env,
              timeout: 60000,
            });
            cmdStdout = tr.stdout;
            cmdStderr = tr.stderr;
            exitCode = 0;
          } catch (e) {
            cmdStdout = e.stdout || "";
            cmdStderr = e.stderr || e.message || "";
            exitCode = typeof e.code === "number" ? e.code : 1;
          }
          tests = parseTestLines(`${cmdStdout}\n${cmdStderr}`);
        }
      } else if (isTestMode && checkExitCode === 0) {
        try {
          const tr = await execFileAsync(
            "cargo",
            ["test", "--", "--nocapture"],
            { cwd: tmpDir, env, timeout: 60000 }
          );
          cmdStdout = tr.stdout;
          cmdStderr = tr.stderr;
        } catch (e) {
          cmdStdout = e.stdout || "";
          cmdStderr = e.stderr || e.message || "";
          exitCode = typeof e.code === "number" ? e.code : 1;
        }
        tests = parseTestLines(`${cmdStdout}\n${cmdStderr}`);
      }

      return {
        available: true,
        cargoVersion: toolchain.cargoVersion,
        rustcVersion: toolchain.rustcVersion,
        mode: isTestMode ? "test" : "check",
        success: exitCode === 0,
        exitCode,
        durationMs: Date.now() - startedAt,
        diagnostics,
        tests,
        stdout: cmdStdout || checkStdout,
        stderr: cmdStderr ? `${checkStderr}\n${cmdStderr}`.trim() : checkStderr,
      };
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  ipcMain.handle("alchemi:ai-chat", async (_event, payload = {}) => {
    const endpoint = String(
      payload.endpoint || "https://integrate.api.nvidia.com/v1/chat/completions"
    );
    const parsed = new URL(endpoint);
    if (parsed.protocol !== "https:") {
      throw new Error("Only HTTPS AI endpoints are permitted.");
    }
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json",
    };
    if (payload.apiKey) {
      headers.Authorization = `Bearer ${payload.apiKey}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 75000);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: payload.model || "meta/llama-3.1-70b-instruct",
          messages: payload.messages || [],
          temperature: typeof payload.temperature === "number" ? payload.temperature : 0.1,
          max_tokens: typeof payload.max_tokens === "number" ? payload.max_tokens : 4096,
          stream: false,
        }),
        signal: controller.signal,
      });
      const text = await res.text().catch(() => "");
      return {
        ok: res.ok,
        status: res.status,
        statusText: res.statusText,
        body: text,
      };
    } finally {
      clearTimeout(timer);
    }
  });
}

function createWindow() {
  const mainWindow = new BrowserWindow({
    width: 1366,
    height: 868,
    minWidth: 1024,
    minHeight: 700,
    title: "ALCHEMI — Automated Legacy Code Transformation Engine",
    backgroundColor: "#0b0f19",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  const isDev = !app.isPackaged;

  if (isDev) {
    const devUrl = process.env.VITE_DEV_SERVER_URL || "http://localhost:5173";
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, "../dist/index.html"));
  }
}

app.whenReady().then(() => {
  registerIpcHandlers();
  createWindow();

  app.on("activate", function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", function () {
  if (process.platform !== "darwin") app.quit();
});
