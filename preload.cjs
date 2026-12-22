const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('mew', (action, args) => ipcRenderer.invoke('mew', action, args))
contextBridge.exposeInMainWorld('onTodayChanged', callback => { ipcRenderer.on('todayChanged', () => callback()) })
