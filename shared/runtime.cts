const path: typeof import('node:path') = require('node:path')
const fs: typeof import('node:fs') = require('original-fs')
const crypto: typeof import('node:crypto') = require('node:crypto')
const { protocol }: typeof import('electron') = require('electron')
const files: Record<string, string> = require('./runtime-files.json')
const localOnly = require('./package.json').localOnly
const start = 'mew-ui://renderer/index.html'
const types: Record<string, string> = {
  '.css': 'text/css',
  '.png': 'image/png',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.html': 'text/html'
}
const digest = (data: Buffer) => crypto.createHash('sha256').update(data).digest('hex')
function verified(name: string) {
  if (!Object.hasOwn(files, name)) throw Error('Unknown asset')
  const file = path.join(__dirname, name)
  if (!fs.lstatSync(file).isFile()) throw Error('Invalid asset')
  const bytes = fs.readFileSync(file)
  if (digest(bytes) !== files[name]) throw Error('Mew package is incomplete. Restore a verified copy.')
  return bytes
}
function init() {
  const listed = new Set(Object.keys(files))
  const required = [
    'package.json',
    'components.json',
    'boot.cjs',
    'runtime.cjs',
    'channel.cjs',
    'preferences.cjs',
    'ui/app.js',
    'ui/home.js',
    'ui/writing.js',
    'main.cjs',
    'preload.cjs',
    'ui/components.js',
    'ui/components.css',
    'ui/index.html',
    'ui/host.js',
    'ui/drafts.js',
    'ui/panels.js',
    'ui/threads.js',
    'ui/sessions.js',
    'ui/sessions.css',
    'ui/run-review.js',
    'ui/run-review.css',
    'ui/style.css',
    'notices/ui-LICENSE',
    'notices/licenses.json',
    'notices/THIRD_PARTY_NOTICES.txt'
  ]
  for (const name of ['loopback.cjs', 'ui/review-project.js', 'ui/review.js', 'ui/review.css']) {
    if (listed.has(name) !== localOnly) throw Error('Unexpected development asset')
  }
  if (required.some(name => !listed.has(name))) throw Error('Missing runtime entry')
  if (!fs.lstatSync(path.join(__dirname, 'runtime-files.json')).isFile()) throw Error('Unexpected inventory')
  function walk(relative: string) {
    for (const entry of fs.readdirSync(path.join(__dirname, relative), { withFileTypes: true })) {
      const name = path.join(relative, entry.name)
      if (entry.isDirectory()) walk(name)
      else if (!entry.isFile() || (name !== 'runtime-files.json' && !listed.delete(name)))
        throw Error('Unexpected runtime entry')
    }
  }
  walk('')
  if (listed.size) throw Error('Missing runtime file')
  for (const name of Object.keys(files)) verified(name)
  const pkg = JSON.parse(verified('package.json').toString())
  const receipt = JSON.parse(verified('components.json').toString())
  if (
    pkg.renderer !== 'shared' ||
    pkg.main !== 'boot.cjs' ||
    pkg.rendererGeneration !== 1 ||
    !require('./channel.cjs').componentSource(receipt, pkg.componentRevision) ||
    pkg.componentVersion !== receipt.package.version ||
    receipt.js !== files['ui/components.js'] ||
    receipt.css !== files['ui/components.css']
  )
    throw Error('Mew renderer does not match its receipt')
  const revision = fs.readFileSync(path.join(__dirname, '..', 'REVISION'), 'utf8')
  if (revision !== pkg.revision + '\n' || receipt.revision !== pkg.revision) throw Error('Mew revision mismatch')
  const resources = fs.readdirSync(path.dirname(__dirname))
  if (resources.some(name => /^(?:app|default_app)\.asar(?:$|\.)/i.test(name))) throw Error('Unexpected archive')
  protocol.registerSchemesAsPrivileged([{ scheme: 'mew-ui', privileges: { standard: true, secure: true } }])
}
function open(win: Electron.BrowserWindow) {
  const session = win.webContents.session
  session.protocol.handle('mew-ui', request => {
    const url = new URL(request.url)
    const name = 'ui' + url.pathname
    const type = types[path.extname(name)]
    if (
      request.method !== 'GET' ||
      url.host !== 'renderer' ||
      url.username ||
      url.password ||
      url.search ||
      !type ||
      !Object.hasOwn(files, name)
    )
      return new Response(null, { status: 404 })
    let body
    try {
      body = verified(name)
    } catch {
      return new Response(null, { status: 500 })
    }
    if (name === 'ui/index.html') {
      const nonce = crypto.randomBytes(24).toString('base64')
      body = body.toString('utf8').replaceAll('__EDITOR_NONCE__', nonce)
      if (localOnly) {
        body = body.replace(
          '<!-- local development tools -->',
          '<link rel="stylesheet" href="review.css"><script defer src="review-project.js"></script><script defer src="review.js"></script>'
        )
      }
    }
    return new Response(body, {
      headers: { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
    })
  })
  session.setPermissionCheckHandler(() => false)
  session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_, done) =>
    done({ cancel: true })
  )
  return win.loadURL(start)
}
module.exports = { init, open, start }
export type Runtime = {init:typeof init,open:typeof open,start:string}
