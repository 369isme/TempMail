'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('TempMailBridge', {
  platform: 'pc',
  copyText: (text) => ipcRenderer.invoke('bridge-copy', text),
  apiRequest: (method, url, headersJson, body) => ipcRenderer.invoke('bridge-api', method, url, headersJson, body),
  openExternal: (url) => ipcRenderer.invoke('bridge-open', url),
  notify: (title, body) => ipcRenderer.invoke('bridge-notify', title, body),
  saveFile: (name, base64, mime) => ipcRenderer.invoke('bridge-save-file', name, base64, mime),
  checkUpdate: (manual) => ipcRenderer.invoke('update-check', manual),
  downloadUpdate: () => ipcRenderer.invoke('update-download'),
  installUpdate: () => ipcRenderer.invoke('update-install'),
  onUpdateStatus: (cb) => ipcRenderer.on('update-status', (_e, status) => cb(status)),
  setTray: (enabled) => ipcRenderer.invoke('bridge-set-tray', enabled),
  onTrayCheckAll: (cb) => ipcRenderer.on('tray-check-all', () => cb())
});
