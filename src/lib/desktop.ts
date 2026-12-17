import type { AlchemiDesktopBridge } from "../types/desktop";

/**
 * Returns the Electron preload bridge when running inside the desktop shell,
 * or undefined when running in a standard browser / test environment.
 */
export function getDesktopBridge(): AlchemiDesktopBridge | undefined {
  if (typeof window === "undefined") return undefined;
  return window.alchemiDesktop;
}

export function isDesktopRuntime(): boolean {
  return Boolean(getDesktopBridge());
}
