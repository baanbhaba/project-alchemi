import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, beforeEach } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ReportPage } from "../pages/ReportPage";
import { createProject } from "../api/client";

describe("ReportPage Navigation, Diff Explorer & Export Menu", () => {
  beforeEach(() => {
    if (typeof sessionStorage !== "undefined") sessionStorage.clear();
  });

  it("navigates across Overview, Diff Explorer (with module filter/stepper), Rollback Plan, and More Formats menu", async () => {
    const project = await createProject({
      name: "Core Ledger Migration",
      repo_url: "local://core-ledger",
      files: {
        "com/corp/TaxCalculator.java": `
          package com.corp;
          public class TaxCalculator {
            public int compute(int cents) { return cents + 10; }
          }
        `,
        "com/corp/LedgerService.java": `
          package com.corp;
          public class LedgerService {
            public String status() { return "ready"; }
          }
        `,
      },
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[`/projects/${project.id}/report`]}>
          <Routes>
            <Route path="/projects/:id/report" element={<ReportPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText(/Migration Report & Export/i)).toBeInTheDocument();
    expect(screen.getByText(/Transformed Module Inventory/i)).toBeInTheDocument();

    // More Formats dropdown reveals secondary exports without cluttering header
    fireEvent.click(screen.getByRole("button", { name: /More Formats/i }));
    expect(screen.getByText(/Single Combined File \(\.rs\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Cargo Manifest \(Cargo\.toml\)/i)).toBeInTheDocument();

    // Jump straight into Code Diffs tab from Overview table button
    const diffJumpButtons = screen.getAllByRole("button", { name: /Diff →/i });
    expect(diffJumpButtons.length).toBeGreaterThan(0);
    fireEvent.click(diffJumpButtons[0]);

    // Master-detail Diff Explorer is active without hardcoded Axum falsehood
    const filterInput = screen.getByLabelText("Filter report modules");
    expect(filterInput).toBeInTheDocument();
    expect(screen.queryByText(/Migrated Rust Axum Source Code/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Migrated Rust Source/i)).toBeInTheDocument();
    expect(screen.getByText(/2\/2 Checks Passed/i)).toBeInTheDocument();

    // Jump to Rollback Plan tab cleanly
    fireEvent.click(screen.getByRole("button", { name: /Rollback Plan/i }));
    expect(await screen.findByText(/Rollback Protocol & Instructions/i)).toBeInTheDocument();
  }, 15000);
});
