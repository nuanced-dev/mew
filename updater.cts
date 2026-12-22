const { createHash, randomUUID }: typeof import('node:crypto') = require('node:crypto')
const { createServer }: typeof import('node:http') = require('node:http')
const { createReadStream, createWriteStream }: typeof import('node:fs') = require('node:fs')
const { mkdtemp, rm }: typeof import('node:fs/promises') = require('node:fs/promises')
const { tmpdir }: typeof import('node:os') = require('node:os')
const { join }: typeof import('node:path') = require('node:path')
const { pipeline }: typeof import('node:stream/promises') = require('node:stream/promises')
const { execFileSync }: typeof import('node:child_process') = require('node:child_process')
const { repository, archive, manifest, newer, validate }: import('./release.cts').Release = require('./release.cjs')

const installed = require('./package.json')
type Update = import('./release.cts').Update
type Transport = (url: string, options: RequestInit) => Promise<Response>
const channel: import('./channel.cts').Channel | undefined = installed.renderer === 'shared' ? require('./channel.cjs') : undefined

async function response(url: string, transport: Transport, timeout: number) {
  const result = await transport(url, { signal: AbortSignal.timeout(timeout) })
  if (!result.ok || !result.body) throw Error('Release download failed')
  return result.body
}

async function json(url: string, transport: Transport, limit: number): Promise<unknown> {
  const chunks = []
  for await (const chunk of await response(url, transport, 30000)) {
    limit -= chunk.length
    if (limit < 0) throw Error('Oversized release metadata')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString())
}

function asset(version: string, name: string) {
  return 'https://github.com/' + repository + '/releases/download/v' + version + '/' + name
}

async function latest(current: string, transport: Transport = fetch) {
  let best = current
  for (let page = 1; ; page++) {
    const releases = await json('https://api.github.com/repos/' + repository +
      '/releases?per_page=100&page=' + page, transport, 8 * 1024 * 1024)
    if (!Array.isArray(releases)) throw Error('Invalid release list')
    for (const release of releases) {
      if (release.draft || release.prerelease || !release.tag_name?.startsWith('v')) continue
      const version = release.tag_name.slice(1)
      try { if (newer(version, best)) best = version } catch { /* unrelated tag */ }
    }
    if (releases.length < 100) break
    if (page >= 20) throw Error('Incomplete release list')
  }
  if (best === current) return
  const candidate = await json(asset(best, manifest), transport, 65536)
  if (channel) return channel.eligible(installed, candidate, best)
  return validate(candidate, best)
}

async function download(update: Update, file: string, transport: Transport = fetch) {
  const hash = createHash('sha256')
  let remaining = update.size
  await pipeline(await response(asset(update.version, archive), transport, 300000),
    async function* (source) {
      for await (const bytes of source) {
        remaining -= bytes.length
        if (remaining < 0) throw Error('Oversized archive')
        hash.update(bytes)
        yield bytes
      }
    }, createWriteStream(file, { flags: 'wx', mode: 0o600 }))
  if (remaining || hash.digest('hex') !== update.sha256) throw Error('Archive mismatch')
}

// Squirrel.Mac receives only the verified bytes. It checks the app signature.
async function stage(native: Pick<Electron.AutoUpdater, 'setFeedURL' | 'checkForUpdates'> & Pick<import('node:events').EventEmitter, 'once' | 'off'>, update: Update, transport: Transport = fetch) {
  const shared = channel?.eligible(installed, update, update.version)
  const dir = await mkdtemp(join(tmpdir(), 'mew-update-'))
  const file = join(dir, archive)
  const path = '/' + randomUUID()
  function port() {
    const address = server.address()
    if (!address || typeof address === 'string') throw Error('Missing loopback address')
    return address.port
  }
  const server = createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end()
    if (req.url === path + '/feed') {
      const url = 'http://127.0.0.1:' + port() + path + '/' + archive
      return res.writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ url, name: update.version }))
    }
    if (req.url !== path + '/' + archive) return res.writeHead(404).end()
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': update.size })
    if (req.method === 'HEAD') return res.end()
    const stream = createReadStream(file)
    stream.on('error', () => res.destroy())
    res.on('close', () => stream.destroy())
    stream.pipe(res)
  })
  try {
    await download(update, file, transport)
    if (channel && shared) await channel.verifyArchive(file, shared)
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => finish(Error('Staging timeout')), 180000)
      const ready = () => finish()
      const missing = () => finish(Error('Update unavailable'))
      function finish(error?: unknown) {
        clearTimeout(timer)
        native.off('error', finish)
        native.off('update-not-available', missing)
        native.off('update-downloaded', ready)
        if (error) reject(error)
        else resolve()
      }
      native.once('error', finish)
      native.once('update-not-available', missing)
      native.once('update-downloaded', ready)
      try {
        native.setFeedURL({ url: 'http://127.0.0.1:' + port() + path + '/feed' })
        native.checkForUpdates()
      } catch (error) { finish(error) }
    })
  } finally {
    server.close()
    server.closeAllConnections()
    await rm(dir, { recursive: true, force: true })
  }
}

function installUpdates({ app, Menu, MenuItem, autoUpdater, dialog }: typeof import('electron')) {
  if (installed.localOnly || installed.verificationOnly || process.platform !== 'darwin' || process.arch !== 'arm64' || !app.isPackaged) return
  try {
    execFileSync('/usr/bin/codesign', ['--verify', '-R',
      '=identifier "dev.nuanced.mew" and anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists',
      join(process.execPath, '../../..')], { stdio: 'ignore' })
  } catch { return } // Development and ad hoc builds cannot migrate via Squirrel.
  if (channel && (installed.verificationOnly || installed.version !== app.getVersion() ||
      !channel.componentSource(require('./components.json'), installed.componentRevision))) return
  const application = Menu.getApplicationMenu()
  const menu = application?.items[0]?.submenu
  if (!menu) return
  const current = app.getVersion()
  const label = 'Check for Updates…'
  const item = new MenuItem({ label, click: () => check(true) })
  menu.insert(1, item)
  Menu.setApplicationMenu(application)
  autoUpdater.on('error', () => {}) // A native callback can arrive after a timeout.
  let staged = false
  async function check(manual: boolean) {
    if (!item.enabled || staged) return
    item.enabled = false
    try {
      const update = await latest(current)
      item.label = update ? 'Update Mew to ' + update.version + '…' : label
      if (!manual) return
      if (!update) return await dialog.showMessageBox({ message: 'Mew ' + current + ' is up to date.' })
      const choice = await dialog.showMessageBox({
        message: 'Download Mew ' + update.version + '?',
        detail: 'The update will install when you quit Mew. Save your work and finish active runs before quitting.',
        buttons: ['Download', 'Later'], cancelId: 1
      })
      if (choice.response !== 0) return
      await stage(autoUpdater, update)
      staged = true
      item.label = 'Update ready on quit'
      const restart = await dialog.showMessageBox({ message: 'Mew ' + update.version + ' is ready.',
        buttons: ['Install on Quit', 'Restart Now'], cancelId: 0 })
      if (restart.response === 1) autoUpdater.quitAndInstall()
    } catch {
      if (manual) await dialog.showMessageBox({ message: 'Mew could not check or prepare the update. Try again later.' })
    } finally { item.enabled = !staged }
  }
  setTimeout(() => check(false), 30000).unref()
  setInterval(() => check(false), 6 * 3600000).unref()
}

module.exports = { installUpdates, latest, stage }
export type Updater = {installUpdates:typeof installUpdates, latest:typeof latest, stage:typeof stage}
