const { app, BrowserWindow, ipcMain, safeStorage, shell, dialog }: typeof import('electron') = require('electron')
const crypto: typeof import('node:crypto') = require('node:crypto')
const fs: typeof import('node:fs') = require('node:fs')
const path: typeof import('node:path') = require('node:path')
type Account = import('./cloud.cts').Account
type Arguments = Record<string, unknown>
interface HomeState {
  days?: unknown
  selected?: string
  repository?: string
  runs?: { project: string, active?: boolean }[]
  projects?: { id: string, repository?: string }[]
}
type Profile = import('./preferences.cts').Profile & { home?: HomeState, library?: string } & Arguments
interface Supervisor {
  tick(): Promise<void>
  stop(): void
  invoke(action: string, args: Arguments | undefined, shared: boolean): Promise<unknown>
}
const { cloud }: {cloud: import('./cloud.cts').Cloud} = require('./cloud.cjs')
const { local }: {local: import('./local.cts').Local} = require('./local.cjs')

const pkg = require('./package.json')
const shared = pkg.renderer === 'shared'
const runtime = shared ? require('./runtime.cjs') : undefined
const preferences: import('./preferences.cts').Preferences | undefined = shared ? require('./preferences.cjs') : undefined
const checkingPackage = shared && process.argv.includes('--verify-shared')
if (pkg.renderer && !shared && pkg.renderer !== 'standalone') throw Error('Unknown Mew renderer')
if (!shared && (process.env.MEW_RENDERER === 'shared' || fs.existsSync(path.join(__dirname, 'components.json'))))
  throw Error('Missing shared UI declaration')
app.setName('Mew')
if (typeof app.setAboutPanelOptions === 'function') {
  app.setAboutPanelOptions({
    applicationName: 'Mew',
    applicationVersion: pkg.version,
    version: '',
    copyright: '© 2026 Nuanced · MIT license (artwork excluded)',
    credits: 'Mew is the harness for serious engineering work—specify what must hold, steer coding agents, and verify the evidence.\nnuanced.dev · github.com/nuanced-dev/mew',
    website: 'https://nuanced.dev'
  })
}
const root = path.join(app.getPath('appData'), 'dev.nuanced.mew')
const floor = path.join(root, 'renderer-generation')
function profileGeneration() {
  const entry = fs.lstatSync(floor, { throwIfNoEntry: false })
  if (!entry) return 0
  const generation = entry.isFile() ? Number(fs.readFileSync(floor, 'utf8')) : NaN
  if (!shared || !Number.isSafeInteger(generation) || generation < 1 || generation > pkg.rendererGeneration)
    throw Error('This profile needs a newer shared version of Mew.')
  return generation
}
if (pkg.localOnly && fs.lstatSync(root, { throwIfNoEntry: false })?.isSymbolicLink())
  throw Error('Use an independent local profile.')
profileGeneration()
fs.mkdirSync(root, { recursive: true, mode: 0o700 })
app.setPath('userData', root)
if (!app.requestSingleInstanceLock()) app.quit()
else app.whenReady().then(async () => {
  if (!checkingPackage && !pkg.localOnly) require('./updater.cjs').installUpdates(require('electron'))
  if (!app.isPackaged && app.dock) app.dock.setIcon(path.join(__dirname, 'assets', 'Mew.png'))
  const isolated = shared && pkg.localOnly && process.argv.includes('--local-sessions')
    ? require('./loopback.cjs')(JSON.parse(fs.readFileSync(3, 'utf8'))) : null
  const file = path.join(root, 'session.bin')
  function check() {
    if (!safeStorage.isEncryptionAvailable() ||
        (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) throw Error()
  }
  function encrypted(file: string) {
    return {
      read() {
        if (!fs.existsSync(file)) return null
        check()
        const value: unknown = JSON.parse(safeStorage.decryptString(fs.readFileSync(file)))
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid encrypted record')
        return value as Arguments
      },
      write(value: unknown) {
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
  // Claim the profile only after successful decryption and before the first shared write.
  function protectProfile() {
    if (!shared || profileGeneration() === pkg.rendererGeneration) return
    const temp = floor + '.' + crypto.randomUUID() + '.tmp'
    try {
      fs.writeFileSync(temp, String(pkg.rendererGeneration), { flag: 'wx', mode: 0o600, flush: true })
      fs.renameSync(temp, floor)
    } finally { fs.rmSync(temp, { force: true }) }
  }
  const encryptedSession = encrypted(file)
  const store = {
    write: encryptedSession.write,
    read() {
      const value = encryptedSession.read()
      if (!value) return null
      if (typeof value.token !== 'string' || !value.token || !Array.isArray(value.history) ||
          (value.library !== undefined && typeof value.library !== 'string')) throw Error('Invalid profile')
      return value as Profile
    }
  }
  let library: string | undefined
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
      const records: import('./writing.cts').Records = {}
      for (const name of documentFiles()) {
        const record = encrypted(path.join(root, name)).read()
        if (!record || typeof record.key !== 'string' || name !== documentPrefix() + record.key + '.bin') throw Error()
        if (typeof record.target !== 'string' || typeof record.original !== 'string' ||
            typeof record.draft !== 'string' || !Array.isArray(record.versions)) throw Error('Invalid document')
        records[record.key] = record as unknown as import('./writing.cts').Records[string]
      }
      return records
    },
    write(records: import('./writing.cts').Records, key: string) {
      if (!/^[a-f0-9-]{36}$/.test(key)) throw Error()
      encrypted(path.join(root, documentPrefix() + key + '.bin')).write(records[key])
    }
  }
  let api: ReturnType<typeof cloud> | undefined
  let supervisor: Supervisor | undefined
  let history: HomeState | undefined
  let signingOut = false
  function saveHome(value: HomeState) {
    const session = store.read()
    if (!session) throw Error()
    store.write({ ...session, home: value })
    if (history?.days !== value.days && !win.isDestroyed()) win.webContents.send('todayChanged')
    history = { ...value }
  }
  const sessionStore = {
    revoke(project?: string, room?: string) { preferences?.revoke(store, project, room) },
    read() {
      const session = store.read()
      protectProfile()
      if (session) {
        history = session.home && { ...session.home }
        library = session.library
        delete session.library
        delete session.home
        delete session.composerDrafts
        delete session.sendingDraft
        delete session.preferences
        delete session.sessionCache
      }
      return session
    },
    write(session: Account | null) {
      if (!session && library) {
        for (const name of documentFiles()) fs.unlinkSync(path.join(root, name))
        library = undefined
      }
      store.write(session && { ...session, home: history, library, ...preferences?.advance(store.read(), session) })
    }
  }
  const timer = setInterval(() => supervisor?.tick().catch(() => {}), 1500)
  const {writing}: {writing: import('./writing.cts').Writing} = require('./writing.cjs')
  const edit = writing(dialog, documents)
  const agent = local(root, dialog)
  const win = new BrowserWindow({
    show: !checkingPackage,
    // Native startup surface, before the system-themed renderer paints.
    backgroundColor: '#0f1218',
    width: 1080, height: 760, minWidth: 680, minHeight: 500,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: { ...(shared && { partition: 'mew-' + crypto.randomUUID() }),
      preload: path.join(__dirname, 'preload.cjs'), sandbox: true,
      contextIsolation: true, nodeIntegration: false }
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', event => event.preventDefault())
  win.webContents.session.setPermissionRequestHandler((_wc, _permission, reply) => reply(false))
  ipcMain.handle('mew', async (event, action: unknown, input: unknown) => {
    if (signingOut || event.senderFrame !== win.webContents.mainFrame || typeof action !== 'string' ||
        (input !== undefined && (!input || typeof input !== 'object' || Array.isArray(input))) ||
        (runtime && event.senderFrame.url !== runtime.start)) return { error: true }
    try {
      const args = input as Arguments | undefined
      if (isolated) return { value: await isolated(action, args) }
      if (action === 'sessionDirectory') return { value: null }
      api ??= cloud(sessionStore, url => shell.openExternal(url))
      if (runtime && preferences && ['preferences', 'preference', 'composerDrafts', 'saveComposerDraft', 'saveComposerDrafts', 'sessionCache', 'saveSessionCache'].includes(action)
          && (await api('state')).connected)
        return { value: preferences.composer(store, action, args) }
      if (runtime && action === 'start') {
        const state = await api('state')
        if (!state.connected) throw Error()
        if (state.pending) {
          if (args?.requestId !== state.pending.requestId) throw Error('Verify the pending request before retrying.')
        } else {
          const active = history?.runs?.some(run => run.project === history?.selected && run.active)
          const destination = history?.repository || (!active && history?.projects?.find(p => p.id === history?.selected)?.repository)
          if (!destination || args?.project !== destination || args.requestId) throw Error('Destination changed')
        }
      }
      if (action === 'logout') {
        // Revoke file handles before yielding to asynchronous browser cleanup.
        // No chooser, draft or retry may race sign-out and recreate the library.
        signingOut = true
        try {
          supervisor?.stop()
          supervisor = history = undefined
          agent.stop()
          await edit('clear')
          if (runtime) await win.webContents.session.clearStorageData()
          return { value: await api('logout') }
        } finally { signingOut = false }
      }
      if (action.startsWith('home') && (await api('state')).connected) {
        supervisor ??= require('./home.cjs').home(root, dialog, history && { ...history }, saveHome) as Supervisor
        return { value: await supervisor.invoke(action, args, shared) }
      }
      if (action.endsWith('Markdown') && (await api('state')).connected && !signingOut)
        return { value: await edit(action, args) }
      if (['localState', 'localLogin', 'localCancel', 'localCheck'].includes(action) && (await api('state')).connected)
        return { value: await agent.invoke(action, args) }
      return { value: await api(action, args) }
    } catch (error) {
      const e = error && typeof error === 'object' ? error as Arguments : {}
      return {
        error: true, status: Number(e.status) || undefined,
        ...(action === 'session' && e.unsupported === true && { unsupported: true })
      }
    }
  })
  app.on('before-quit', () => {
    clearInterval(timer)
    supervisor?.stop()
    agent.stop()
  })
  if (!checkingPackage) app.on('second-instance', () => win.show())
  if (runtime) await runtime.open(win)
  else win.loadFile('ui/index.html')
})
app.on('window-all-closed', () => app.quit())
