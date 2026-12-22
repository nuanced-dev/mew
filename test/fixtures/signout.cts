// Hidden packaged Electron. Keep the preload, IPC, navigation policy, renderer
// and filesystem real. Substitute only external services and injected failures.
const { app, safeStorage, dialog }: typeof import('electron') = require('electron')
const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const fs: typeof import('node:fs') = require('node:fs')
const { join, basename }: typeof import('node:path') = require('node:path')
const { randomUUID }: typeof import('node:crypto') = require('node:crypto')

app.setActivationPolicy('prohibited')
const home = process.cwd()
const stage = process.env.STAGE!
assert(app.isPackaged && process.argv.includes('--verify-shared') && process.argv.includes('--use-mock-keychain'))
assert(home === process.env.HOME && home === process.env.CFFIXED_USER_HOME && /^isolated-[\w-]+$/.test(basename(home)))
assert(['clean', 'confirm', 'interrupted', 'restart'].includes(stage))
const receipt = join(home, 'check-' + stage)
assert.equal(fs.readFileSync(receipt, 'utf8'), 'start')
const step = (name: string) => fs.writeFileSync(receipt, name)
const fail = () => app.exit(1)
process.on('uncaughtException', fail)
process.on('unhandledRejection', fail)
setTimeout(fail, 34000)
app.setPath('appData', home)
app.setPath('sessionData', home)
const root = join(home, 'dev.nuanced.mew')
const file = join(root, 'session.bin')
const original = join(home, 'Original.md')
const library = randomUUID()
const key = randomUUID()
const record = join(root, 'writing-' + library + '-' + key + '.bin')
const marker = file + '.signed-out-' + library
const provider = join(root, 'codex', 'provider-control')
const restart = stage === 'restart'
let unavailable = stage === 'confirm'
let blockRemoval = false
let blockPartition = false
let reads = 0
let afterLogout = 0
let clears = 0
let clearedWhilePaired = false
const storage = {
  isEncryptionAvailable() {
    if (!fs.existsSync(file)) afterLogout++
    return !unavailable
  },
  encryptString: (value: string) => Buffer.from('fixture:' + value),
  decryptString(bytes: Buffer) {
    reads++
    assert(bytes.toString().startsWith('fixture:'))
    return bytes.toString().slice(8)
  }
}
Object.assign(safeStorage, storage)
assert.equal(safeStorage.decryptString, storage.decryptString)
Object.assign(require('node:child_process'), { spawn() { throw Error('Offline') } })
Object.assign(dialog, { showOpenDialog: async () => ({ filePaths: [original] }) })
globalThis.fetch = async (url, options) => {
  assert(String(url).endsWith('/api/mew/v1/runs') && options?.method === 'GET')
  return Response.json({ runs: [] })
}
if (!restart) {
  fs.mkdirSync(root)
  const session = { library, token: randomUUID(), history: [], pending: {
    requestId: randomUUID(), project: 'https://github.com/example/project', prompt: 'Unsent request'
  } }
  fs.writeFileSync(file, storage.encryptString(JSON.stringify(session)), { flag: 'wx' })
  fs.writeFileSync(original, 'Original', { flag: 'wx' })
  const document = { key, target: original, original: 'Original', draft: 'Recovered', versions: [] }
  fs.writeFileSync(record, storage.encryptString(JSON.stringify(document)), { flag: 'wx' })
  fs.mkdirSync(join(root, 'codex'))
  fs.writeFileSync(provider, 'unchanged', { flag: 'wx' })
  // Interrupted before the session was removed. The next start must preserve the library.
  if (stage === 'confirm') fs.writeFileSync(marker, '', { flag: 'wx' })
}
const remove = fs.rmSync
fs.rmSync = (target, options) => {
  if (blockRemoval && target === file) throw Error('Cannot remove session')
  if (stage === 'interrupted' && target === record) throw Error('Document busy')
  remove(target, options)
}

app.on('browser-window-created', (_, win) => {
  // A confirm dialog can order a hidden macOS window to the front.
  win.setFocusable(false)
  win.setOpacity(0)
  win.setIgnoreMouseEvents(true)
  win.on('show', () => win.hide())
  win.on('focus', fail)
  const partition = win.webContents.session
  const clear = partition.clearStorageData.bind(partition)
  partition.clearStorageData = async options => {
    if (fs.existsSync(file)) clearedWhilePaired = true
    if (blockPartition) throw Error('Partition busy')
    await clear(options)
    clears++
  }
  win.webContents.once('did-finish-load', () => exercise(win).catch(fail))
})

async function exercise(win: Electron.BrowserWindow) {
  assert(!win.isVisible())
  const wc = win.webContents
  const js = (expression: string) => wc.executeJavaScript(expression, true)
  const until = (expression: string) => js(
    'new Promise(resolve => { const timer = setInterval(() => { if (' + expression +
    ') { clearInterval(timer); resolve(true) } }, 20) })')
  const send = wc.debugger.sendCommand.bind(wc.debugger)
  wc.debugger.attach('1.3')
  await send('Page.enable')
  const answers = stage === 'confirm' ? [false, true, true] : [true]
  wc.debugger.on('message', (_, method, params) => {
    if (method === 'Page.javascriptDialogClosed') win.hide()
    if (method !== 'Page.javascriptDialogOpening') return
    assert(params.type === 'confirm' && params.message.includes('Signing out removes') && answers.length)
    void send('Page.handleJavaScriptDialog', { accept: answers.shift() }).catch(fail)
  })
  async function click(selector: string) {
    const node = 'document.querySelector(' + JSON.stringify(selector) + ')'
    await until(node + '?.getClientRects().length && !' + node + '.disabled')
    const { x, y } = await js('(() => { const el = ' + node + '; el.scrollIntoView({block:"center"});' +
      'const r = el.getBoundingClientRect(); return { x:r.x+r.width/2, y:r.y+r.height/2 } })()')
    for (const type of ['mousePressed', 'mouseReleased'])
      await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
  }
  if (!restart) {
    if (unavailable) {
      step('storage-denied')
      await until("!$('tryAgain').hidden")
      assert(await js("$('sign').hidden && $('account').textContent === 'Unavailable'"))
      assert(!reads && fs.existsSync(file))
      unavailable = false
      await click('#tryAgain')
    }
    step('open-workspace')
    await until("!$('workspace').hidden")
    assert(reads > 0)
    await js("localStorage.test = sessionStorage.test = 'private'")
    if (stage === 'confirm') {
      step('dirty-document')
      await js("openDocument('openMarkdown')")
      assert(!fs.existsSync(marker) && await js("draft.value === 'Recovered'"))
      unavailable = true
      await js("draft.replace(0, draft.value.length, 'Unsaved'); draft.oninput()")
      await until('dirty && !pendingWrite')
      step('dirty-composer')
      await click('#homeView .composer-textarea')
      await send('Input.insertText', { text: 'Unsent message' })
      await until("!$('retryDraft').hidden && workspaceHost.unsaved()")
    }
    step('settings')
    await click('button[aria-label="Projects"]')
    await click('button[aria-label="Settings"]')
    const bytes = fs.readFileSync(file)
    const draft = fs.readFileSync(record)
    if (stage === 'confirm') {
      for (const attempt of ['cancel', 'removal-failed']) {
        step(attempt)
        blockRemoval = attempt === 'removal-failed'
        await click('#out')
        if (blockRemoval) await until("$('signOutStatus').textContent.includes('Couldn’t sign out')")
        await until("!$('out').disabled")
        assert(await js("dirty && draft.value === 'Unsaved' && localStorage.test === 'private'"))
        assert(await js("document.querySelector('#homeView .composer-textarea').value.includes('Unsent message')"))
        assert.deepEqual(fs.readFileSync(file), bytes)
        assert.deepEqual(fs.readFileSync(record), draft)
        assert(!clears)
      }
      blockRemoval = false
      blockPartition = true
    }
    step('confirmed-reload')
    const loaded = new Promise<void>(resolve => wc.once('did-finish-load', () => resolve()))
    await click('#out')
    await loaded
    step('dialog-answers')
    assert(!answers.length)
    step('session-removed')
    assert(!fs.existsSync(file))
    assert(!win.isFocused() && win.getOpacity() === 0)
    if (stage !== 'clean') {
      step('cleanup-blocked')
      await until("!$('tryAgain').hidden")
      assert(await js("$('account').textContent === 'Signed out'"))
      assert(await js("$('workspace').hidden && $('sign').hidden && $('hint').textContent.includes('removing local data')"))
      assert(await js("window.mew('pair').then(reply => reply.signOutPending === true)"))
      if (stage === 'interrupted') {
        assert(fs.existsSync(record) && !afterLogout && fs.statSync(marker).size === 0)
        step('passed')
        return app.exit(0)
      }
      blockPartition = false
      await click('#tryAgain')
    }
  }
  step('signed-out')
  await until("!$('sign').hidden && $('workspace').hidden && $('account').textContent === 'Signed out'")
  assert(!clearedWhilePaired && (restart || clears === 1))
  assert(await js("!localStorage.test && !sessionStorage.test && !$('notice').textContent"))
  assert(await js("window.mew('state').then(reply => reply.value.connected === false)"))
  for (const action of ['draftMarkdown', 'saveComposerDraft', 'homeState', 'localCheck'])
    assert(await js("window.mew('" + action + "', {}).then(reply => reply.error === true)"))
  assert(!fs.readdirSync(root).some(name => /^(writing-|session\.bin)/.test(name)))
  assert(!afterLogout && (!restart || !reads))
  assert.equal(fs.readFileSync(original, 'utf8'), 'Original')
  assert.equal(fs.readFileSync(provider, 'utf8'), 'unchanged')
  assert(fs.existsSync(join(root, 'renderer-generation')))
  step('passed')
  app.exit(0)
}

const payload = join(__dirname, '../payload')
require(join(payload, 'runtime.cjs')).init()
require(join(payload, 'main.cjs'))
