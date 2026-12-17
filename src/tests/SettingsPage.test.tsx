import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { SettingsPage } from "../pages/SettingsPage";
import { useAuthStore } from "../store/useAuthStore";

describe("SettingsPage Live API Connectivity Tester", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      isAuthenticated: true,
      username: "baanbhaba",
      role: "SUPER_DEV",
      isDevMode: true,
      devApiKey: "",
      devBaseUrl: "https://integrate.api.nvidia.com/v1",
    });
  });

  it("reports real HTTP failure honestly when AI key/server is unconfigured, then passes when valid responses arrive", async () => {
    let allowAiPass = false;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url === "/api/v1/ai/chat") {
        return new Response(
          JSON.stringify({ error: "NVIDIA_API_KEY is not configured. Live AI output required." }),
          { status: 500, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url === "/nvidia-api/chat/completions") {
        if (!allowAiPass) {
          return new Response(JSON.stringify({ error: "Invalid API key" }), { status: 401 });
        }
        return new Response(
          JSON.stringify({
            model: "meta/llama-3.1-70b-instruct",
            choices: [{ message: { content: '{"pong":true}' } }],
            usage: { total_tokens: 12 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url === "/api/v1/projects") {
        return new Response(JSON.stringify([{ id: "p-1" }]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (url === "/api/verify/cargo-status") {
        return new Response(
          JSON.stringify({ available: true, cargoVersion: "cargo 1.100.0", rustcVersion: "rustc 1.100.0" }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response("Not Found", { status: 404 });
    });

    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>
    );

    expect(screen.getByText(/Live API Connectivity Tester/i)).toBeInTheDocument();

    // 1. Test AI endpoint with no key -> should honestly show HTTP 500 error, never fake PASS
    fireEvent.click(screen.getByRole("button", { name: /Test AI Endpoint/i }));
    const errMatches = await screen.findAllByText(/NVIDIA_API_KEY is not configured/i);
    expect(errMatches.length).toBeGreaterThanOrEqual(1);
    expect(screen.getByTestId("api-probe-raw-output")).toHaveTextContent("NVIDIA_API_KEY is not configured");
    expect(screen.getByText(/HTTP 500/)).toBeInTheDocument();

    // 2. Enter custom key and run all endpoints -> hits /nvidia-api/chat/completions, /api/v1/projects, /api/verify/cargo-status
    allowAiPass = true;
    const keyInput = screen.getByPlaceholderText(/Enter your NVIDIA NIM/i);
    fireEvent.change(keyInput, { target: { value: "nvapi-test-key" } });

    fireEvent.click(screen.getByRole("button", { name: /Test All Endpoints/i }));

    expect(await screen.findByText(/Backend online · returned 1 persisted project/i)).toBeInTheDocument();
    expect(await screen.findByText(/cargo 1\.100\.0/i)).toBeInTheDocument();
    const pongMatches = await screen.findAllByText(/\{"pong":true\}/);
    expect(pongMatches.length).toBeGreaterThanOrEqual(1);
    expect(fetchSpy).toHaveBeenCalledWith(
      "/nvidia-api/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer nvapi-test-key" }),
      })
    );
  });
});
