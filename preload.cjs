const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('mew', (action, args) => ipcRenderer.invoke('mew', action, args))
