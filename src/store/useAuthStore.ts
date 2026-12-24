import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { fetchApi } from "../api/client";
import { logger, setCorrelationId } from "../lib/logger";
import { type UserRole, normalizeRole } from "../lib/permissions";
import { setAuthSession, clearAuthSession, sessionStorageAdapter } from "../lib/secureStorage";

const DEFAULT_NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1";
export const AIMLAPI_BASE_URL = "https://api.aimlapi.com/v1";

function isLocalDemoAuthEnabled(): boolean {
  const metaEnv = (typeof import.meta !== "undefined" ? (import.meta as any).env : undefined) || {};
  const isDesktopRuntime =
    typeof window !== "undefined" &&
    (window.location?.protocol === "file:" || Boolean((window as any).electronAPI));
  return Boolean(
    metaEnv.DEV || metaEnv.MODE === "test" || metaEnv.VITE_ALLOW_DEMO_AUTH === "true" || isDesktopRuntime
  );
}

interface AuthState {
  isAuthenticated: boolean;
  username: string | null;
  role: UserRole;
  token: string | null;
  isDevMode: boolean;
  devApiKey: string;
  devBaseUrl: string;
  login: (u: string, p: string) => Promise<boolean>;
  logout: () => void;
  setDevApiConfig: (apiKey: string, baseUrl: string) => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      isAuthenticated: false,
      username: null,
      role: "VIEWER" as UserRole,
      token: null,
      isDevMode: false,
      devApiKey: "",
      devBaseUrl: DEFAULT_NVIDIA_BASE_URL,
      login: async (u: string, p: string) => {
        const cleanUser = u.trim();
        const cleanPass = p.trim();

        if (!cleanUser || !cleanPass) return false;

        if (isLocalDemoAuthEnabled()) {
          const lowerUser = cleanUser.toLowerCase();
          if ((lowerUser === "baanbhaba" || lowerUser === "baan") && cleanPass === "baanbhaba") {
            const devUsername = lowerUser === "baan" ? "baan" : "baanbhaba";
            setAuthSession(`${devUsername}-dev-session-active`, devUsername);
            set({
              isAuthenticated: true,
              username: devUsername,
              role: "SUPER_DEV",
              isDevMode: true,
              devApiKey: "",
              devBaseUrl: DEFAULT_NVIDIA_BASE_URL,
              token: `${devUsername}-dev-session-active`,
            });
            setCorrelationId(`${devUsername}-dev`);
            logger.info("auth", `Dev user ${devUsername} authenticated (local/dev mode)`);
            return true;
          }

          if (cleanUser === "admin" && cleanPass === "admin") {
            setAuthSession("admin-session-token", "admin");
            set({
              isAuthenticated: true,
              username: "admin",
              role: "ADMIN",
              isDevMode: false,
              token: "admin-session-token",
            });
            setCorrelationId("admin");
            logger.info("auth", "Admin user authenticated (local/dev mode)");
            return true;
          }
        }

        try {
          // Send request to backend database authentication service
          const res = await fetchApi<{
            success: boolean;
            username: string;
            role?: string;
            token?: string;
            devApiKey?: string;
          }>("/auth/login", {
            method: "POST",
            body: JSON.stringify({ username: cleanUser, password: cleanPass }),
          });

          if (res && res.success) {
            const token = res.token || "session-token-active";
            const username = res.username || cleanUser;
            const resolvedRole = normalizeRole(res.role, username);
            setAuthSession(token, username);
            set({
              isAuthenticated: true,
              username,
              role: resolvedRole,
              isDevMode: resolvedRole === "SUPER_DEV",
              token,
              devApiKey: res.devApiKey || "",
            });
            setCorrelationId(username);
            logger.info("auth", "User authenticated via backend", { username, role: resolvedRole });
            return true;
          }
          return false;
        } catch (err) {
          logger.error("auth", "Authentication failed", {}, err instanceof Error ? err : new Error(String(err)));
          return false;
        }
      },
      logout: () => {
        clearAuthSession();
        setCorrelationId(null);
        logger.info("auth", "User logged out");
        set({
          isAuthenticated: false,
          username: null,
          role: "VIEWER" as UserRole,
          token: null,
          isDevMode: false,
          devApiKey: "",
          devBaseUrl: DEFAULT_NVIDIA_BASE_URL,
        });
      },
      setDevApiConfig: (apiKey, baseUrl) => {
        set({
          devApiKey: apiKey,
          devBaseUrl: baseUrl || DEFAULT_NVIDIA_BASE_URL,
        });
      },
    }),
    {
      name: "ema-auth-store",
      storage: createJSONStorage(() => sessionStorageAdapter),
    }
  )
);
