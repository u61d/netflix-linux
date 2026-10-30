const { contextBridge, ipcRenderer } = require('electron');

try {
  contextBridge.exposeInMainWorld('statsAPI', {
    getStats: () => ipcRenderer.invoke('get-watch-stats'),
  });
} catch (error) {
  console.error('Failed to expose stats API:', error);
}
