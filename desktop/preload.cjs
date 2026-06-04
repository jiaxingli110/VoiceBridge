const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("voiceBridgeDesktop", {
  platform: process.platform,
  isDesktop: true,
  createRealtimeSecret: (request) =>
    ipcRenderer.invoke("voicebridge:create-realtime-secret", request),
});
