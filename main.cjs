const { app, BrowserWindow, ipcMain, safeStorage, shell, dialog } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { cloud } = require('./cloud.cjs')
const { local } = require('./local.cjs')

app.setName('Mew')
const root = path.join(app.getPath('appData'), 'dev.nuanced.mew')
fs.mkdirSync(root, { recursive: true, mode: 0o700 })
app.setPath('userData', root)
if (!app.requestSingleInstanceLock()) app.quit()
else app.whenReady().then(() => {
  if (!app.isPackaged && app.dock) app.dock.setIcon(path.join(__dirname, 'assets', 'Mew.png'))
  const file = path.join(root, 'session.bin')
  function check() {
    if (!safeStorage.isEncryptionAvailable() ||
        (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) throw Error()
  }
  const store = {
    read() {
      if (!fs.existsSync(file)) return null
      check()
      return JSON.parse(safeStorage.decryptString(fs.readFileSync(file)))
    },
    write(value) {
      if (!value) return fs.rmSync(file, { force: true })
      check()
      fs.writeFileSync(file + '.tmp', safeStorage.encryptString(JSON.stringify(value)), { mode: 0o600 })
      fs.renameSync(file + '.tmp', file)
    }
  }
  let api
  const edit = require('./writing.cjs').writing(dialog)
  const agent = local(root, dialog)
  const win = new BrowserWindow({
    width: 1080, height: 760, minWidth: 680, minHeight: 500,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true,
      contextIsolation: true, nodeIntegration: false }
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', event => event.preventDefault())
  win.webContents.session.setPermissionRequestHandler((_wc, _permission, reply) => reply(false))
  ipcMain.handle('mew', async (event, action, args) => {
    if (event.senderFrame !== win.webContents.mainFrame) return { error: true }
    try {
      api ??= cloud(store, url => shell.openExternal(url))
      if (action === 'logout') { agent.stop(); await edit('clear') }
      if (action.endsWith('Markdown') && (await api('state')).connected)
        return { value: await edit(action, args) }
      if (action.startsWith('local') && (await api('state')).connected)
        return { value: await agent.invoke(action, args) }
      return { value: await api(action, args) }
    } catch (e) {
      return { error: true, status: Number(e.status) || undefined }
    }
  })
  app.on('before-quit', agent.stop)
  app.on('second-instance', () => win.show())
  win.loadFile('ui/index.html')
})
app.on('window-all-closed', () => app.quit())
