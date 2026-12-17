const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  platform: process.platform,
  version: process.versions.electron,
});

contextBridge.exposeInMainWorld("alchemiDesktop", {
  platform: process.platform,
  electronVersion: process.versions.electron,
  openJavaFolder: () => ipcRenderer.invoke("alchemi:open-java-folder"),
  exportRustProject: (payload) => ipcRenderer.invoke("alchemi:export-rust-project", payload),
  checkRustCode: (payload) => ipcRenderer.invoke("alchemi:check-rust-code", payload),
  getToolchainStatus: () => ipcRenderer.invoke("alchemi:get-toolchain-status"),
  aiChat: (payload) => ipcRenderer.invoke("alchemi:ai-chat", payload),
});
