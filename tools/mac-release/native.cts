// Exercise the signed candidate on a disposable pre-generation profile with real safeStorage.
const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const fs: typeof import('node:fs') = require('node:fs')
const { join }: typeof import('node:path') = require('node:path')
const { randomUUID }: typeof import('node:crypto') = require('node:crypto')
const { _electron }: typeof import('playwright') = require('playwright')
type App = import('playwright').ElectronApplication
type Page = import('playwright').Page
const phase = process.argv[2]
const folder = fs.realpathSync(process.argv[3])
const home = join(folder,'home')
const executablePath = join(folder,'Mew.app/Contents/MacOS/Mew')
const seedFile = join(folder,'fixture.json')
const manifest = JSON.parse(fs.readFileSync('out/delivery/mew-update.json','utf8'))
function fixture() {
  const library = randomUUID(), key = randomUUID()
  const pending = {project:'https://github.com/example/project',requestId:randomUUID(),prompt:'Pending request'}
  return {
    session:{token:randomUUID(),library,pending,history:[{id:randomUUID(),prompt:'Previous request'}]},
    document:{key,target:join(home,'Original.md'),original:'Original',draft:'Unfinished',versions:[],
      review:{comments:[{quote:'Saved',messages:['Review this']}],note:'Unsent note'}},
    drafts:[['home','Unsent text',null,randomUUID()],['other','Other draft',pending.project,randomUUID()]],
    scope:{key:randomUUID()+':'+randomUUID(),writer:randomUUID()},
    cache:{draft:'Private session draft',body:{requestId:randomUUID()}}
  }
}
type Seed = ReturnType<typeof fixture>
// Emit only fixed checkpoints. Never relay exception text or profile data.
function checkpoint(step:string) {
  console.log('native-check:'+step)
}
async function launch(version:string) {
  checkpoint('launch')
  // Supplying the executable explicitly avoids the test browser's keychain switches.
  const app = await _electron.launch({executablePath,timeout:30000,cwd:home,
    env:{HOME:home,CFFIXED_USER_HOME:home,TMPDIR:folder+'/',PATH:'/usr/bin:/bin',
      NODE_USE_ENV_PROXY:'1',HTTPS_PROXY:'http://127.0.0.1:1',NO_PROXY:'127.0.0.1,localhost'},
    args:['--noerrdialogs','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']})
  try {
    // Explicit executables can expose the debugger before Mew selects its
    // profile. Wait for the real window before inspecting Electron paths.
    checkpoint('window')
    const page = await app.firstWindow({timeout:30000})
    page.setDefaultTimeout(20000)
    checkpoint('identity')
    const info = await app.evaluate(({app}) => ({
      root:app.getPath('userData'), version:app.getVersion(), packaged:app.isPackaged,
      mock:app.commandLine.hasSwitch('use-mock-keychain')
    }))
    assert.equal(info.version,version)
    assert(info.packaged && !info.mock)
    checkpoint('profile')
    const root = fs.realpathSync(info.root)
    assert(root.startsWith(home + '/') && root.endsWith('/dev.nuanced.mew'))
    checkpoint('preload')
    await page.waitForFunction(() => typeof (window as unknown as {mew?:unknown}).mew === 'function')
    return {app,root,page}
  } catch (error) {
    app.process().kill('SIGKILL')
    throw error
  }
}
async function ipc(page:Page, action:string, args?:object) {
  return page.evaluate(({action,args}) => (window as unknown as {
    mew:(action:string,args?:object)=>Promise<{value?:unknown,error?:boolean}>
  }).mew(action,args),{action,args})
}
async function call(page:Page, action:string, args?:object) {
  const result = await ipc(page,action,args)
  assert(!result.error)
  return result.value
}
// A blocked main process cannot report its own dialogs. Sample only the
// presence of an on-screen SecurityAgent window, never its title or contents.
function promptStatus() {
  const { spawnSync }:typeof import('node:child_process') = require('node:child_process')
  const result = spawnSync('/usr/bin/swift', ['-e', `
    import AppKit
    guard let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements],
      kCGNullWindowID) as? [[String: Any]] else { exit(2) }
    let visible = windows.contains { window in
      guard let pid = window[kCGWindowOwnerPID as String] as? Int32 else { return false }
      return NSRunningApplication(processIdentifier: pid)?.bundleIdentifier == "com.apple.SecurityAgent"
    }
    exit(visible ? 41 : 42)
  `], {stdio:'ignore', timeout:15000, env:{PATH:'/usr/bin:/bin',HOME:home,TMPDIR:folder+'/'}})
  console.log('native-prompt:'+(result.status === 41 ? 'visible' : result.status === 42 ? 'not-observed' : 'unknown'))
}
async function encrypt(app:App, target:string, data:object, record:'session'|'document') {
  const input = JSON.stringify(data)
  const timer = setTimeout(promptStatus, 15000)
  try {
    checkpoint(record+'-availability')
    assert(await app.evaluate(({safeStorage}) => safeStorage.isEncryptionAvailable()))
    checkpoint(record+'-encrypt')
    const bytes = await app.evaluate(({safeStorage}, text) => [...safeStorage.encryptString(text)], input)
    checkpoint(record+'-decrypt')
    assert(await app.evaluate(({safeStorage}, {bytes,input}) =>
      safeStorage.decryptString(Buffer.from(bytes)) === input, {bytes,input}))
    checkpoint(record+'-persist')
    fs.writeFileSync(target,Buffer.from(bytes),{mode:0o600,flag:'wx'})
  } finally { clearTimeout(timer) }
}
async function initialize() {
  const seed = fixture()
  assert.equal(fs.realpathSync(home),home)
  const {app,root,page} = await launch(manifest.version)
  try {
    assert.deepEqual(JSON.parse(JSON.stringify(await call(page,'state'))),{connected:false,history:[]})
    checkpoint('fixture')
    fs.writeFileSync(seedFile,JSON.stringify(seed),{mode:0o600,flag:'wx'})
    fs.writeFileSync(seed.document.target,seed.document.original,{flag:'wx'})
    // Seed in a separate directory. The first real profile read must claim
    // the renderer generation only after decryption succeeds.
    const profile = join(home,'Library','Application Support','dev.nuanced.mew')
    assert.equal(root,profile)
    await encrypt(app,join(folder,'session.bin'),seed.session,'session')
    await encrypt(app,join(folder,'writing-'+seed.session.library+'-'+seed.document.key+'.bin'),seed.document,'document')
    checkpoint('closing')
  } finally { await app.close() }
  fs.rmSync(join(root,'renderer-generation'),{force:true})
  for (const file of ['session.bin','writing-'+seed.session.library+'-'+seed.document.key+'.bin']) {
    assert(!fs.existsSync(join(root,file)))
    fs.renameSync(join(folder,file),join(root,file))
  }
}
async function checkState(page:Page, seed:Seed) {
  const {pending,history} = seed.session
  assert.deepEqual(await call(page,'state'),{connected:true,pending,history})
  const doc = await call(page,'recoverMarkdown',{key:seed.document.key}) as Record<string,unknown>
  assert.equal(doc.draft,seed.document.draft)
  assert.deepEqual(doc.review,seed.document.review)
  assert.equal(fs.readFileSync(seed.document.target,'utf8'),seed.document.original)
}
async function recover(seed:Seed) {
  const {app,root,page} = await launch(manifest.version)
  try {
    checkpoint('read')
    const session = join(root,'session.bin')
    if (phase === 'denied') {
      assert((await ipc(page,'state')).error)
      assert((await ipc(page,'saveComposerDrafts',{entries:[]})).error)
      assert(!fs.existsSync(join(root,'renderer-generation')))
      return
    }
    if (phase === 'signed-out') {
      assert.deepEqual(JSON.parse(JSON.stringify(await call(page,'state'))),{connected:false,history:[]})
      assert(!fs.existsSync(session))
      return
    }
    await checkState(page,seed)
    assert.equal(fs.readFileSync(join(root,'renderer-generation'),'utf8'),String(manifest.rendererGeneration))
    if (phase === 'restore') {
      await call(page,'saveComposerDrafts',{entries:seed.drafts})
      await call(page,'sessionCache',seed.scope)
      await call(page,'saveSessionCache',{...seed.scope,value:seed.cache})
      fs.writeFileSync(session+'.'+randomUUID()+'.tmp','interrupted',{flag:'wx'})
    }
    checkpoint('drafts')
    assert.deepEqual(await call(page,'composerDrafts'),seed.drafts)
    assert.deepEqual(await call(page,'sessionCache',seed.scope),seed.cache)
    const bytes = fs.readFileSync(session)
    assert(!bytes.includes(seed.session.token) && !bytes.includes(seed.cache.draft))
    const paired = await app.evaluate(({safeStorage},{payload,token}) =>
      JSON.parse(safeStorage.decryptString(Buffer.from(payload))).token === token,
      {payload:[...bytes],token:seed.session.token})
    assert(paired)
    if (phase === 'restart') {
      checkpoint('settings')
      await page.locator('#workspace').waitFor({state:'visible'})
      await page.keyboard.press('Meta+,')
      for (const confirm of [false,true]) {
        page.once('dialog',async dialog => {
          assert(dialog.type() === 'confirm' && dialog.message().includes('Signing out removes'))
          if (confirm) await dialog.accept()
          else await dialog.dismiss()
        })
        await page.locator('#out').click()
        if (!confirm) {
          await checkState(page,seed)
          assert.deepEqual(await call(page,'composerDrafts'),seed.drafts)
        }
      }
      checkpoint('welcome')
      await page.locator('#sign').waitFor({state:'visible'})
      assert.deepEqual(JSON.parse(JSON.stringify(await call(page,'state'))),{connected:false,history:[]})
      assert(!fs.readdirSync(root).some(file => file.startsWith('session.bin') || file.startsWith('writing-')))
    }
  } finally { await app.close() }
}
async function run() {
  assert(process.platform === 'darwin' && process.arch === 'arm64' && process.env.RUNNER_ENVIRONMENT === 'github-hosted')
  assert(process.env.GITHUB_JOB === 'native-migration' && process.env.GITHUB_REPOSITORY === 'nuanced-dev/mew')
  assert(folder.startsWith(fs.realpathSync(process.env.RUNNER_TEMP!)+'/mew-upgrade-'))
  assert(fs.realpathSync(executablePath) === executablePath && manifest.revision === process.env.MEW_REVISION)
  if (phase === 'seed') return initialize()
  const seed:Seed = JSON.parse(fs.readFileSync(seedFile,'utf8'))
  assert(['denied','restore','restart','signed-out'].includes(phase))
  await recover(seed)
}
run().catch(() => { console.error('Native verification failed',phase); process.exit(1) })
