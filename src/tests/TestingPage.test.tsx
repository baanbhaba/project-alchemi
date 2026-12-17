import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TestingPage } from "../pages/TestingPage";
import { createProject } from "../api/client";

describe("TestingPage (Rust Verification & Test Runner)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders transpiled crate modules, starter Rust tests, and executes cargo test via middleware", async () => {
    const project = await createProject({
      name: "Rust Test Service",
      repo_url: "local://rust-test-service",
      files: {
        "com/corp/Account.java": `
          package com.corp;
          public class Account {
            private double balance = 10.0;
            public double getBalance() { return balance; }
          }
        `,
      },
    });

    const originalFetch = globalThis.fetch;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/verify/cargo-status") {
        return new Response(
          JSON.stringify({ available: true, cargoVersion: "cargo 1.85.0", rustcVersion: "rustc 1.85.0" }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url === "/api/verify/cargo-stream") {
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(JSON.stringify({ type: "meta", command: "cargo test" }) + "\n"));
            controller.enqueue(
              encoder.encode(
                JSON.stringify({ type: "stdout", line: "test alchemi_tests::smoke_construct_account ... ok" }) + "\n"
              )
            );
            controller.enqueue(
              encoder.encode(
                JSON.stringify({
                  type: "done",
                  available: true,
                  cargoVersion: "cargo 1.85.0",
                  mode: "test",
                  success: true,
                  exitCode: 0,
                  durationMs: 420,
                  diagnostics: [],
                  tests: [{ name: "alchemi_tests::smoke_construct_account", status: "ok" }],
                  stdout: "test alchemi_tests::smoke_construct_account ... ok\n",
                  stderr: "",
                }) + "\n"
              )
            );
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { "Content-Type": "application/x-ndjson; charset=utf-8" },
        });
      }
      return originalFetch(input, init);
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[`/projects/${project.id}/testing`]}>
          <Routes>
            <Route path="/projects/:id/testing" element={<TestingPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText(/Rust Verification & Test Runner/i)).toBeInTheDocument();
    expect(await screen.findByText("cargo 1.85.0")).toBeInTheDocument();
    expect(await screen.findByText("src/com/corp/account.rs")).toBeInTheDocument();

    // Interactive local terminal command: ls & cat Cargo.toml
    const terminalInput = screen.getByLabelText("Cargo terminal command input");
    fireEvent.change(terminalInput, { target: { value: "ls" } });
    fireEvent.keyDown(terminalInput, { key: "Enter", code: "Enter" });
    const termOutput = screen.getByTestId("cargo-terminal-output");
    expect(termOutput.textContent).toContain("src/com/corp/account.rs");

    fireEvent.change(terminalInput, { target: { value: "cat Cargo.toml" } });
    fireEvent.keyDown(terminalInput, { key: "Enter", code: "Enter" });
    expect(termOutput.textContent).toContain('name = "rust_test_service"');

    // Ensure starter tests actually call public methods on the struct
    const editorTextarea = screen.getByLabelText("Rust unit test harness", { selector: "textarea" }) as HTMLTextAreaElement;
    expect(editorTextarea.value).toContain("fn verify_account()");
    expect(editorTextarea.value).toContain("instance.get_balance()");

    // Run live streaming cargo test
    const runTestBtn = screen.getByRole("button", { name: /Run cargo test/i });
    await waitFor(() => expect(runTestBtn).not.toBeDisabled());
    fireEvent.click(runTestBtn);

    expect(await screen.findByText("alchemi_tests::smoke_construct_account")).toBeInTheDocument();
    expect(screen.getByText("PASS")).toBeInTheDocument();
    expect(termOutput.textContent).toContain("test alchemi_tests::smoke_construct_account ... ok");
    expect(fetchSpy).toHaveBeenCalledWith("/api/verify/cargo-stream", expect.objectContaining({ method: "POST" }));
  });
});
