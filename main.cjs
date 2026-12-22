const { app, BrowserWindow, ipcMain, safeStorage, shell, dialog } = require('electron')
const crypto = require('node:crypto')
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
  require('./updater.cjs').installUpdates(require('electron'))
  if (!app.isPackaged && app.dock) app.dock.setIcon(path.join(__dirname, 'assets', 'Mew.png'))
  const file = path.join(root, 'session.bin')
  function check() {
    if (!safeStorage.isEncryptionAvailable() ||
        (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) throw Error()
  }
  function encrypted(file) {
    return {
      read() {
        if (!fs.existsSync(file)) return null
        check()
        return JSON.parse(safeStorage.decryptString(fs.readFileSync(file)))
      },
      write(value) {
        if (!value) return fs.rmSync(file, { force: true })
        check()
        const temp = file + '.' + crypto.randomUUID() + '.tmp'
        try {
          fs.writeFileSync(temp, safeStorage.encryptString(JSON.stringify(value)), { flag: 'wx', mode: 0o600, flush: true })
          fs.renameSync(temp, file)
        } finally { fs.rmSync(temp, { force: true }) }
      }
    }
  }
  const store = encrypted(file)
  let library
  function documentPrefix() {
    if (!library) {
      const session = store.read()
      if (!session) throw Error()
      const key = crypto.randomUUID()
      store.write({ ...session, library: key })
      library = key
    }
    if (!/^[a-f0-9-]{36}$/.test(library)) throw Error()
    return 'writing-' + library + '-'
  }
  function documentFiles() {
    const prefix = documentPrefix()
    return fs.readdirSync(root).filter(name => name.startsWith(prefix) && /^[a-f0-9-]{36}\.bin$/.test(name.slice(prefix.length)))
  }
  const documents = {
    read() {
      const records = {}
      for (const name of documentFiles()) {
        const record = encrypted(path.join(root, name)).read()
        if (!record || name !== documentPrefix() + record.key + '.bin') throw Error()
        records[record.key] = record
      }
      return records
    },
    write(records, key) {
      if (!/^[a-f0-9-]{36}$/.test(key)) throw Error()
      encrypted(path.join(root, documentPrefix() + key + '.bin')).write(records[key])
    }
  }
  let api, supervisor, history
  function saveHome(value) {
    const session = store.read()
    if (!session) throw Error()
    store.write({ ...session, home: value })
    if (history?.days !== value.days && !win.isDestroyed()) win.webContents.send('todayChanged')
    history = { ...value }
  }
  const sessionStore = {
    read() {
      const session = store.read()
      if (session) {
        history = session.home && { ...session.home }
        library = session.library
        delete session.library
        delete session.home
      }
      return session
    },
    write(session) {
      if (!session && library) {
        for (const name of documentFiles()) fs.unlinkSync(path.join(root, name))
        library = undefined
      }
      store.write(session && { ...session, home: history, library })
    }
  }
  const timer = setInterval(() => supervisor?.tick().catch(() => {}), 1500)
  const edit = require('./writing.cjs').writing(dialog, documents)
  const agent = local(root, dialog)
  const win = new BrowserWindow({
    // Native startup surface, before the system-themed renderer paints.
    backgroundColor: '#0f1218',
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
      api ??= cloud(sessionStore, url => shell.openExternal(url))
      if (action === 'logout') {
        supervisor?.stop()
        supervisor = history = undefined
        agent.stop()
        await edit('clear')
      }
      if (action.startsWith('home') && (await api('state')).connected) {
        supervisor ??= require('./home.cjs').home(root, dialog, history && { ...history }, saveHome)
        return { value: await supervisor.invoke(action, args) }
      }
      if (action.endsWith('Markdown') && (await api('state')).connected)
        return { value: await edit(action, args) }
      if (['localState', 'localLogin', 'localCancel', 'localCheck'].includes(action) && (await api('state')).connected)
        return { value: await agent.invoke(action, args) }
      return { value: await api(action, args) }
    } catch (e) {
      return { error: true, status: Number(e.status) || undefined }
    }
  })
  app.on('before-quit', () => {
    clearInterval(timer)
    supervisor?.stop()
    agent.stop()
  })
  app.on('second-instance', () => win.show())
  win.loadFile('ui/index.html')
})
app.on('window-all-closed', () => app.quit())
