const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const fs: typeof import('node:fs') = require('node:fs')
const path: typeof import('node:path') = require('node:path')
const os: typeof import('node:os') = require('node:os')
const vm: typeof import('node:vm') = require('node:vm')
const { createRequire }: typeof import('node:module') = require('node:module')

// Execute packaged startup with a disposable appData root and a fake OS storage boundary.
async function migration(app:string) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-profile-'))
  const root = path.join(tmp, 'dev.nuanced.mew')
  const file = path.join(root, 'session.bin')
  const legacy = { token: 'synthetic', pending: { requestId: 'pending' }, history: [{ id: 'run' }] }
  const storage = { getSelectedStorageBackend: () => 'fixture', isEncryptionAvailable: () => true,
    encryptString: (text:string) => Buffer.from('fixture:' + text),
    decryptString: (bytes:Buffer) => { assert(bytes.toString().startsWith('fixture:')); return bytes.toString().slice(8) } }
  // Model a standalone package even when the parent job is staging a shared release.
  async function boot(renderer = 'standalone') {
    type Handler = (event:{senderFrame:object},action:string,args:object)=>Promise<{value:unknown}>
    type Home = {selected:string, repository?:string, childModel?:string}
    interface Results {
      state:{connected:boolean,pending:unknown,history:unknown[],library?:unknown}
      homeState:Home
      homePreferences:Home
      openMarkdown:{id:string}
      searchMarkdown:{key:string}[]
      recoverMarkdown:{draft:string}
    }
    let invoke:Handler, startup:Promise<void>|undefined, loaded:string|undefined
    const frame = {}
    const electron = {
      app: { isPackaged: true, setName: (name:string) => assert.equal(name, 'Mew'),
        getPath: (key:string) => { assert.equal(key, 'appData'); return tmp },
        setPath: (key:string, value:string) => { assert.equal(key, 'userData'); assert.equal(value, root) },
        requestSingleInstanceLock: () => true, on() {},
        whenReady: () => ({ then: (fn:()=>Promise<void>) => { startup = fn() } }) },
      dialog: { showOpenDialog: async () => ({ filePaths: [path.join(tmp, 'Book.md')] }) },
      safeStorage: storage, ipcMain: { handle: (_:string, handler:Handler) => { invoke = handler } },
      BrowserWindow: class {
        webContents = { send() {}, mainFrame: frame, setWindowOpenHandler() {}, on() {}, reload() {},
          session: { setPermissionRequestHandler() {} } }
        isDestroyed() { return false }
        constructor({ webPreferences }:{webPreferences:Electron.WebPreferences}) {
          assert.equal(webPreferences.preload, path.join(app, 'preload.cjs'))
          assert(webPreferences.sandbox && webPreferences.contextIsolation && webPreferences.nodeIntegration === false)
        }
        loadFile(file:string) { loaded = file }
      }
    }
    const entry = path.join(app, 'main.cjs')
    const load = createRequire(entry)
    vm.runInNewContext(fs.readFileSync(entry, 'utf8'), {
      require: (name:string) => name === 'electron' ? electron : load(name),
      process: { env: { MEW_RENDERER: renderer }, platform: process.platform, argv: [] },
      __dirname: app, setInterval() {}, clearInterval() {}
    })
    await startup
    assert.equal(loaded, 'ui/index.html')
    return async <K extends string>(action:K, args:object = {}) => structuredClone((await invoke({ senderFrame: frame }, action, args)).value) as K extends keyof Results ? Results[K] : unknown
  }
  try {
    fs.mkdirSync(root)
    fs.writeFileSync(file, storage.encryptString(JSON.stringify(legacy)))
    // A standalone build must never load an already migrated shared profile.
    const floor = path.join(root, 'renderer-generation')
    const oldBytes = fs.readFileSync(file)
    await assert.rejects(boot('shared'), /Missing shared UI declaration/)
    fs.writeFileSync(floor, '1')
    await assert.rejects(boot(), /newer shared version/)
    assert.deepEqual(fs.readFileSync(file), oldBytes)
    fs.unlinkSync(floor)
    const call = await boot()
    const state = await call('state')
    assert(state.connected && !('token' in state))
    assert.deepEqual(state.pending, legacy.pending)
    assert.deepEqual(state.history, legacy.history)
    assert.equal((await call('homeState')).selected, 'home')
    const repository = 'https://github.com/example/project'
    await call('homeRepository', { repository })
    assert.equal((await call('homePreferences', { model: 'test-model' })).childModel, 'test-model')
    fs.writeFileSync(path.join(tmp, 'Book.md'), 'Original')
    const opened = await call('openMarkdown')
    await call('draftMarkdown', { id: opened.id, draft: 'Recovered text', review: { comments: [] } })
    await call('discard')
    assert.equal(JSON.parse(storage.decryptString(fs.readFileSync(file))).token, legacy.token)
    const again = await boot()
    assert((await again('state')).connected)
    assert.deepEqual((await again('state')).history, legacy.history)
    assert.equal((await again('homeState')).repository, repository)
    assert.equal((await again('homeState')).childModel, 'test-model')
    const [match] = await again('searchMarkdown', { query: 'recovered' })
    assert.equal((await again('recoverMarkdown', match)).draft, 'Recovered text')
    assert.equal((await again('state')).library, undefined)
    const original = fs.readFileSync(file)
    storage.isEncryptionAvailable = () => false
    assert.equal(await (await boot())('state'), undefined)
    assert.deepEqual(fs.readFileSync(file), original)
    storage.isEncryptionAvailable = () => true
    const records = fs.readdirSync(root).filter((name:string) => name.startsWith('writing-'))
    assert.equal(records.length, 1)
    const other = { token: 'synthetic-other', history: [] }
    fs.writeFileSync(file, storage.encryptString(JSON.stringify(other)))
    const isolated = await boot()
    assert.equal((await isolated('homeState')).repository, undefined)
    assert.deepEqual(await isolated('searchMarkdown', { query: '' }), [])
    assert.equal(await isolated('recoverMarkdown', match), undefined)
    fs.writeFileSync(file, original)
    const restored = await boot()
    const id = require('node:crypto').randomUUID()
    const otherRecord = path.join(root, 'writing-' + id + '-' + id + '.bin')
    const interrupted = [file + '.' + id + '.tmp', path.join(root, records[0] + '.' + id + '.tmp')]
    for (const entry of [otherRecord, ...interrupted]) fs.writeFileSync(entry, 'control', { flag:'wx' })
    await restored('logout')
    assert.equal(fs.readFileSync(otherRecord, 'utf8'), 'control')
    assert(!interrupted.some(entry => fs.existsSync(entry)))
    assert(!fs.existsSync(path.join(root, records[0])))
    assert.equal(await restored('searchMarkdown', { query: '' }), undefined)
    assert.equal(fs.readFileSync(path.join(tmp, 'Book.md'), 'utf8'), 'Original')
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}
module.exports = { migration }
