// Run the real document IPC handler in a separate process. The mock OS
// boundary has a fresh, in-memory key per test and no network or provider.
const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const { fork }: typeof import('node:child_process') = require('node:child_process')
const crypto: typeof import('node:crypto') = require('node:crypto')
const fs: typeof import('node:fs') = require('node:fs')
const { createRequire }: typeof import('node:module') = require('node:module')
const path: typeof import('node:path') = require('node:path')
const vm: typeof import('node:vm') = require('node:vm')

type Seed = boolean | {token:string, history:unknown[]}
type Boot = { app:string, profile:string, key:Buffer, seed:Seed }
type Handler = (event:{senderFrame:object}, action:string, args:unknown) => Promise<unknown>
export interface Host {
  pid:number
  call(action:string, args?:unknown): Promise<unknown>
  stop(): Promise<void>
}
async function boot({ app, profile, key, seed }:Boot) {
  const root = path.join(profile, 'dev.nuanced.mew')
  const entry = path.join(app, 'main.cjs')
  const load = createRequire(entry)
  const frame:{url?:string} = {}
  let reloads = 0
  let invoke:Handler, startup:Promise<void>|undefined, choose:Promise<void>|undefined, release:()=>void, unavailable = false
  const storage = {
    isEncryptionAvailable: () => !unavailable,
    getSelectedStorageBackend: () => 'test',
    encryptString(text:string) {
      const nonce = crypto.randomBytes(12)
      const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce)
      return Buffer.concat([nonce, cipher.update(text), cipher.final(), cipher.getAuthTag()])
    },
    decryptString(bytes:Buffer) {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12))
      decipher.setAuthTag(bytes.subarray(-16))
      return Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]).toString()
    }
  }
  if (seed) {
    fs.mkdirSync(root, { recursive:true, mode:0o700 })
    const session = seed === true ? { token:crypto.randomUUID(), history:[] } : seed
    fs.writeFileSync(path.join(root, 'session.bin'), storage.encryptString(JSON.stringify(session)),
      { flag:'wx', mode:0o600 })
  }
  const electron = {
    app: {
      isPackaged:true, setName() {}, on() {}, requestSingleInstanceLock:() => true,
      getPath(name:string) { assert.equal(name, 'appData'); return profile },
      setPath(name:string, value:string) { assert.equal(name, 'userData'); assert.equal(value, root) },
      whenReady:() => ({ then(fn:()=>Promise<void>) { startup = fn() } })
    },
    safeStorage:storage,
    ipcMain:{ handle(name:string, fn:Handler) { assert.equal(name, 'mew'); invoke = fn } },
    dialog:{
      async showOpenDialog() {
        if (choose) await choose
        return { filePaths:[path.join(profile, 'Release.md')] }
      },
      async showSaveDialog() { return { filePath:path.join(profile, 'Copy.md') } }
    },
    protocol:{ registerSchemesAsPrivileged() {} },
    BrowserWindow:class {
      webContents = { mainFrame:frame, setWindowOpenHandler() {}, on() {}, send() {}, reload() { reloads++ },
        session:{ protocol:{ handle() {} }, webRequest:{ onBeforeRequest() {} },
          setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, clearStorageData() {} } }
      loadFile() {}
      loadURL(url:string) { frame.url = url }
      isDestroyed() { return false }
    }
  }
  function run(name:string):unknown {
    const module = { exports:{} }
    const source = path.join(app, name)
    vm.runInNewContext(fs.readFileSync(source, 'utf8'), {
      require(specifier:string) {
        if (specifier === 'electron') return electron
        if (specifier === 'original-fs') return fs
        if (specifier === './runtime.cjs') return run('runtime.cjs')
        if (specifier === './updater.cjs') return { installUpdates() {} }
        if (specifier === './cloud.cjs') return { cloud:(store:unknown) =>
          load(specifier).cloud(store, assert.fail, () => assert.fail('Unexpected request')) }
        return load(specifier)
      },
      process:{ env:{}, argv:[], platform:process.platform }, __dirname:app, module,
      setInterval() {}, clearInterval() {}, URL, Response
    }, { filename:source })
    return module.exports
  }
  run('main.cjs')
  await startup
  return async (action:string, args:unknown) => {
    if (action === 'blockChooser') {
      choose = new Promise(resolve => { release = resolve })
      return true
    }
    if (action === 'releaseChooser') { release(); return true }
    if (action === 'failStorage') { unavailable = !!args; return true }
    assert.match(action, /^(?:state|logout|(?:open|new|copy|save|search|recover|compare|takeDisk|draft)Markdown|(?:saveSessionCache|sessionCache|composerDrafts|saveComposerDrafts?|preferences?))$/)
    const before = reloads
    const result = await invoke({ senderFrame:frame }, action, args)
    return reloads === before ? result : { ...result as object, reload: true }
  }
}

if (require.main === module && process.send) {
  process.once('message', async options => {
    const handle = await boot(options as Boot)
    process.on('message', async message => {
      const { id, action, args } = message as {id:number,action:string,args:unknown}
      const result = await handle(action, args)
      process.send!({ id, result })
    })
    process.send!({ ready:true })
  })
}

function startHost(profile:string, key:Buffer, seed:Seed = false, app = path.resolve(__dirname, '../..')) {
  const child = fork(__filename, [], { serialization:'advanced', env:{ HOME:profile, TMPDIR:profile } })
  const pending = new Map<number,{resolve(value:unknown):void,reject(error:Error):void}>()
  let sequence = 0
  const exit = new Promise(resolve => child.once('exit', code => {
    for (const waiter of pending.values()) waiter.reject(Error('Fixture host exited'))
    resolve(code)
  }))
  const stop = async () => {
    if (child.connected) child.disconnect()
    assert.equal(await exit, 0)
  }
  const call = (action:string, args?:unknown) => new Promise((resolve, reject) => {
    const id = ++sequence
    pending.set(id, { resolve, reject })
    child.send({ id, action, args })
  })
  return new Promise<Host>((resolve, reject) => {
    child.once('error', reject)
    exit.then(() => reject(Error('Fixture host exited before startup')))
    child.on('message', message => {
      const { id, ready, result } = message as {id:number,ready?:boolean,result:unknown}
      if (ready) return resolve({ pid:child.pid!, call, stop })
      pending.get(id)!.resolve(result)
      pending.delete(id)
    })
    child.send({ app, profile, key, seed })
  })
}
module.exports = { startHost }
export type Hosts = {startHost:typeof startHost}
