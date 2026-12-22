const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('mew', (action, args) => ipcRenderer.invoke('mew', action, args))
contextBridge.exposeInMainWorld('onTodayChanged', callback => { ipcRenderer.on('todayChanged', () => callback()) })

// Keep the floating controls clear of native traffic lights after zooming out.
if (location.protocol === 'mew-ui:') {
  const { webFrame } = require('electron')
  function windowInsets() {
    const scale = Math.max(1, 1 / webFrame.getZoomFactor())
    document.documentElement.style.setProperty('--mew-left', 84 * scale + 'px')
    document.documentElement.style.setProperty('--mew-top', 40 * scale + 'px')
  }
  window.addEventListener('DOMContentLoaded', windowInsets)
  window.addEventListener('resize', windowInsets)
}
