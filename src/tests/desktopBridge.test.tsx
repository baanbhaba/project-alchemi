import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { validateRustSyntaxAndCompilationWithToolchain } from "../lib/verification/syntaxCompilationValidator";
import { DashboardPage } from "../pages/DashboardPage";
import { SettingsPage } from "../pages/SettingsPage";
import { useAuthStore } from "../store/useAuthStore";
import type { AlchemiDesktopBridge } from "../types/desktop";

describe("Electron Desktop Bridge Integration", () => {
  const originalDesktop = window.alchemiDesktop;

  beforeEach(() => {
    vi.restoreAllMocks();
    window.alchemiDesktop = undefined;
    useAuthStore.setState({
      isAuthenticated: true,
      username: "baanbhaba",
      role: "SUPER_DEV",
      isDevMode: true,
      devApiKey: "",
      devBaseUrl: "https://integrate.api.nvidia.com/v1",
    });
  });

  afterEach(() => {
    window.alchemiDesktop = originalDesktop;
  });

  it("uses built-in AST verifier when alchemiDesktop is absent, and merges cargo diagnostics when present", async () => {
    const validRust = "pub struct Ledger { pub total: i64 }\npub fn ping() -> i32 { 1 }";
    const staticOnly = await validateRustSyntaxAndCompilationWithToolchain(validRust);
    expect(staticOnly.status).toBe("passed");
    expect(staticOnly.metrics.rust_compiler_verified).toBe(false);

    const checkRustCode = vi.fn().mockResolvedValueOnce({
      available: true,
      cargoVersion: "cargo 1.85.0",
      success: true,
      diagnostics: [],
    });
    window.alchemiDesktop = {
      platform: "linux",
      electronVersion: "34.2.0",
      openJavaFolder: vi.fn(),
      exportRustProject: vi.fn(),
      checkRustCode,
      getToolchainStatus: vi.fn(),
    } satisfies AlchemiDesktopBridge;

    const cargoVerified = await validateRustSyntaxAndCompilationWithToolchain(validRust);
    expect(checkRustCode).toHaveBeenCalledTimes(1);
    expect(cargoVerified.status).toBe("passed");
    expect(cargoVerified.metrics.rust_compiler_verified).toBe(true);
    expect(cargoVerified.metrics.cargo_version).toBe("cargo 1.85.0");

    checkRustCode.mockResolvedValueOnce({
      available: true,
      cargoVersion: "cargo 1.85.0",
      success: false,
      diagnostics: [
        {
          level: "error",
          code: "E0308",
          message: "mismatched types",
          file: "src/lib.rs",
          line: 2,
        },
      ],
    });

    const cargoFailed = await validateRustSyntaxAndCompilationWithToolchain(validRust);
    expect(cargoFailed.status).toBe("failed");
    expect(cargoFailed.issues.some((i) => i.category === "cargo_E0308")).toBe(true);
  });

  it("renders 'Open Local Folder' in DashboardPage when alchemiDesktop is exposed", async () => {
    const openJavaFolder = vi.fn().mockResolvedValue({
      canceled: false,
      folderPath: "/tmp/sample-java-repo",
      folderName: "sample-java-repo",
      files: {
        "src/Main.java": "public class Main { public int ok() { return 1; } }",
      },
      javaFileCount: 1,
      totalFileCount: 1,
      projectType: "plain" as const,
      combinedJavaCode: "// === File: src/Main.java ===\npublic class Main { public int ok() { return 1; } }",
    });

    window.alchemiDesktop = {
      platform: "linux",
      electronVersion: "34.2.0",
      openJavaFolder,
      exportRustProject: vi.fn(),
      checkRustCode: vi.fn(),
      getToolchainStatus: vi.fn(),
    };

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <DashboardPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const openBtn = await screen.findByRole("button", { name: /Open Local Folder/i });
    fireEvent.click(openBtn);

    await waitFor(() => expect(openJavaFolder).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("sample-java-repo")).toBeInTheDocument();
  });

  it("displays detected Rust Toolchain status badge in SettingsPage when running in Electron", async () => {
    window.alchemiDesktop = {
      platform: "linux",
      electronVersion: "34.2.0",
      openJavaFolder: vi.fn(),
      exportRustProject: vi.fn(),
      checkRustCode: vi.fn(),
      getToolchainStatus: vi.fn().mockResolvedValue({
        available: true,
        cargoAvailable: true,
        cargoVersion: "cargo 1.85.0",
        rustcVersion: "rustc 1.85.0",
      }),
    };

    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>
    );

    const badge = await screen.findByTestId("desktop-toolchain-badge");
    expect(badge).toHaveTextContent("Detected: cargo 1.85.0");
  });
});
