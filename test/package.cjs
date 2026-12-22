const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const vm = require('node:vm')
const { createRequire } = require('node:module')

const bundle = path.resolve(process.argv[2] || 'out/Mew-darwin-arm64/Mew.app')
const contents = path.join(bundle, 'Contents')
const resources = path.join(contents, 'Resources')
const app = path.join(resources, 'app')
const version = process.env.MEW_RELEASE_VERSION ?? require('../package.json').version
const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8' }).trim()
run('codesign', '--verify', '--deep', '--strict', bundle)
assert.equal(run('lipo', '-archs', path.join(contents, 'MacOS/Mew')), 'arm64')
for (const [key, value] of Object.entries({
  CFBundleName: 'Mew', CFBundleDisplayName: 'Mew', CFBundleExecutable: 'Mew',
  CFBundleIdentifier: 'dev.nuanced.mew', CFBundleIconFile: 'Mew.icns',
  CFBundleVersion: version, CFBundleShortVersionString: version
})) assert.equal(run('plutil', '-extract', key, 'raw', '-o', '-', path.join(contents, 'Info.plist')), value)
assert.equal(require(path.join(app, 'package.json')).version, version)
assert.equal(fs.readFileSync(path.join(resources, 'REVISION'), 'utf8').trim(), run('git', 'rev-parse', 'HEAD'))
assert.deepEqual(fs.readFileSync(path.join(resources, 'Mew.icns')), fs.readFileSync('assets/Mew.icns'))
assert(!fs.existsSync(path.join(resources, 'default_app.asar')))
for (const name of ['main', 'cloud', 'local', 'home', 'priorities', 'automations', 'schedule', 'worktrees',
  'release', 'updater', 'preload', 'writing']) {
  const file = name + '.cjs'
  assert.deepEqual(fs.readFileSync(path.join(app, file)), fs.readFileSync(file))
}
for (const file of fs.readdirSync('ui'))
  assert.deepEqual(fs.readFileSync(path.join(app, 'ui', file)), fs.readFileSync(path.join('ui', file)))

// Execute packaged startup with a disposable appData root and a fake OS storage boundary.
async function migration() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-profile-'))
  const root = path.join(tmp, 'dev.nuanced.mew')
  const file = path.join(root, 'session.bin')
  const legacy = { token: 'synthetic', pending: { requestId: 'pending' }, history: [{ id: 'run' }] }
  const storage = { isEncryptionAvailable: () => true,
    encryptString: text => Buffer.from('fixture:' + text),
    decryptString: bytes => { assert(bytes.toString().startsWith('fixture:')); return bytes.toString().slice(8) } }
  async function boot() {
    let invoke, startup
    const frame = {}
    const electron = {
      app: { isPackaged: true, setName: name => assert.equal(name, 'Mew'),
        getPath: key => { assert.equal(key, 'appData'); return tmp },
        setPath: (key, value) => { assert.equal(key, 'userData'); assert.equal(value, root) },
        requestSingleInstanceLock: () => true, on() {},
        whenReady: () => ({ then: fn => { startup = fn() } }) },
      safeStorage: storage, ipcMain: { handle: (_, handler) => { invoke = handler } },
      BrowserWindow: class {
        webContents = { send() {}, mainFrame: frame, setWindowOpenHandler() {}, on() {},
          session: { setPermissionRequestHandler() {} } }
        isDestroyed() { return false }
        loadFile() {}
      }
    }
    const entry = path.join(app, 'main.cjs')
    const load = createRequire(entry)
    vm.runInNewContext(fs.readFileSync(entry, 'utf8'), {
      require: name => name === 'electron' ? electron : load(name),
      process, __dirname: app, setInterval() {}, clearInterval() {}
    })
    await startup
    return async (action, args = {}) => structuredClone((await invoke({ senderFrame: frame }, action, args)).value)
  }
  try {
    fs.mkdirSync(root)
    fs.writeFileSync(file, storage.encryptString(JSON.stringify(legacy)))
    const call = await boot()
    const state = await call('state')
    assert(state.connected && !('token' in state))
    assert.deepEqual(state.pending, legacy.pending)
    assert.deepEqual(state.history, legacy.history)
    assert.equal((await call('homeState')).selected, 'home')
    assert.equal((await call('homePreferences', { model: 'test-model' })).childModel, 'test-model')
    await call('discard')
    assert.equal(JSON.parse(storage.decryptString(fs.readFileSync(file))).token, legacy.token)
    const again = await boot()
    assert((await again('state')).connected)
    assert.deepEqual((await again('state')).history, legacy.history)
    assert.equal((await again('homeState')).childModel, 'test-model')
    const original = fs.readFileSync(file)
    storage.isEncryptionAvailable = () => false
    assert.equal(await (await boot())('state'), undefined)
    assert.deepEqual(fs.readFileSync(file), original)
    console.log('Verified arm64 package, version, modules and synthetic session continuity', version)
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}
migration().catch(error => { console.error(error); process.exitCode = 1 })
