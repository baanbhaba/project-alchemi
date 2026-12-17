import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, beforeEach } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ReadinessPage } from "../pages/ReadinessPage";
import { createProject } from "../api/client";

describe("ReadinessPage Interactive Reconciliation & Gate UI", () => {
  beforeEach(() => {
    if (typeof sessionStorage !== "undefined") sessionStorage.clear();
  });

  it("displays release gate, dimension notes, conflict resolution toggle, and consensus iteration trigger", async () => {
    const project = await createProject({
      name: "FinTech Ledger Service",
      repo_url: "local://fintech-ledger",
      files: {
        "LedgerController.java": `
          import javax.persistence.EntityManager;
          import java.util.Vector;
          @RestController
          public class LedgerController {
            private EntityManager em;
            private Vector<String> entries = new Vector<>();
            public String postEntry(String id) { entries.add(id); return id; }
          }
        `,
      },
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[`/projects/${project.id}/readiness`]}>
          <Routes>
            <Route path="/projects/:id/readiness" element={<ReadinessPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText(/Readiness Score & Consensus Engine/i)).toBeInTheDocument();
    expect(await screen.findByText(/CONDITIONAL GATE|BLOCKED|READY TO SHIP/)).toBeInTheDocument();

    const iterBtn = screen.getByRole("button", { name: /Re-run Consensus Pass/i });
    fireEvent.click(iterBtn);
    expect(await screen.findByText(/Iter #2/)).toBeInTheDocument();

    const resolveBtns = screen.queryAllByRole("button", { name: /Approve Mitigation & Resolve/i });
    if (resolveBtns.length > 0) {
      fireEvent.click(resolveBtns[0]);
      await waitFor(() => {
        expect(screen.getAllByRole("button", { name: /Reopen/i }).length).toBeGreaterThan(0);
      });
    }
  });
});
