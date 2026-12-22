// A higher version alone cannot move an existing shared-renderer installation
// onto the standalone channel. Squirrel must still validate the app signature.
const { createHash }: typeof import('node:crypto') = require('node:crypto')
const { execFile }: typeof import('node:child_process') = require('node:child_process')
const { promisify }: typeof import('node:util') = require('node:util')
const { validate, newer }: import('./release.cts').Release = require(__filename.endsWith('.cts') ? './release.cts' : './release.cjs')
interface Identity {
  renderer: string
  rendererGeneration: number
  componentRevision: string
  componentVersion: string
  version: string
}
interface Inventory extends Identity {
  revision: string
  runtimeSha256: string
}
interface Receipt {
  package: Record<string, unknown> & {tools?: Record<string, string>}
  modules: {name: string, license: string, version: string}[]
  externalImports: unknown[]
  diagrams: boolean
  js: string
  css: string
  inputsSha256: string
}
type Sidecar = {name: string, size: number, type: string}
const run = promisify(execFile)
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const gitId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value)
const sha256 = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const generation = (number: unknown): number is number => typeof number === 'number' && Number.isSafeInteger(number) && number > 0
function check(value: unknown, reason: string): asserts value {
  if (!value) throw Error('Incompatible Mew update — ' + reason)
}
function eligible(current: Identity, input: unknown, version: string) {
  const data = validate(input, version)
  check(typeof data.componentVersion === 'string', 'missing component version')
  check(newer(version, current.version), 'version must increase')
  check(current.renderer === 'shared' && data.renderer === 'shared', 'wrong renderer')
  check(
    generation(current.rendererGeneration) &&
      generation(data.rendererGeneration) &&
      data.rendererGeneration >= current.rendererGeneration,
    'renderer generation'
  )
  check(!newer(current.componentVersion, data.componentVersion), 'UI package downgrade')
  check(
    current.componentVersion !== data.componentVersion || current.componentRevision === data.componentRevision,
    'UI source changed without a new version'
  )
  check(
    gitId(data.revision) && gitId(data.componentRevision) && sha256(data.runtimeSha256),
    'missing pinned source or runtime inventory'
  )
  return data as typeof data & Inventory
}

function componentSource(value: unknown, revision: string): value is Receipt {
  if (!value || typeof value !== 'object') return false
  const receipt = value as Receipt
  const ui = receipt?.package
  return (
    ui?.name === '@nuanced/ui' &&
    ui.license === 'MIT' &&
    ui.repository === 'nuanced-dev/ui' &&
    gitId(ui.revision) &&
    ui.revision === revision &&
    receipt.diagrams === false &&
    Array.isArray(receipt.externalImports) &&
    receipt.externalImports.length === 0 &&
    ui.inputsSha256 === receipt.inputsSha256 &&
    Array.isArray(receipt.modules) &&
    receipt.modules.every(
      item =>
        item?.name &&
        item.license &&
        item.version &&
        !/^(?:mermaid|@mermaid-js\/.*|layout-base|cose-base|cytoscape.*|elkjs)$/.test(item.name)
    ) &&
    ['react', 'react-dom', '@codemirror/view', '@codemirror/state'].every(id => {
      const entries = receipt.modules.filter(item => item.name === id)
      return entries.length === 1 && (!id.startsWith('react') || entries[0].version === ui.tools?.[id])
    }) &&
    [
      ui.sourceSha256,
      ui.archiveSha256,
      ui.lockSha256,
      ui.outputSha256,
      ui.packSha256,
      ui.packageSha256,
      receipt.js,
      receipt.css,
      receipt.inputsSha256
    ].every(sha256)
  )
}
async function command(program: string, args: string[], maxBuffer: number) {
  const { stdout } = await run('/usr/bin/' + program, args, {
    encoding: 'buffer',
    env: { LC_ALL: 'C', PATH: '/usr/bin:/bin' },
    timeout: 15000,
    maxBuffer
  })
  return stdout
}
const contents = 'Mew.app/Contents/'
const resources = contents + 'Resources/'
const application = resources + 'app/'
// ditto --sequesterRsrc puts AppleDouble sidecars next to a mirrored directory
// tree. Accept only metadata for entries actually present in the app.
async function verifyMetadata(file: string, metadata: Sidecar[], entries: Map<string, string>) {
  const sizes = []
  const limit = 8 * 1024 * 1024
  let total = 0
  for (const { name, type, size } of metadata) {
    const path = name.slice('__MACOSX/'.length)
    if (type === 'd') {
      check(!size && (name === '__MACOSX' || entries.get(path) === 'd'), 'orphan metadata directory')
      continue
    }
    const start = path.lastIndexOf('/') + 1
    const target = path.slice(0, start) + path.slice(start + 2)
    total += size
    check(
      type === '-' && path.startsWith('._', start) && entries.has(target) && size >= 26 && total <= limit,
      'invalid metadata sidecar'
    )
    sizes.push(size)
  }
  if (!sizes.length) return
  const bytes = await command('unzip', ['-p', file, '__MACOSX/*'], limit)
  check(bytes.length === total, 'wrong metadata size')
  let offset = 0
  for (const size of sizes) {
    const data = bytes.subarray(offset, offset + size)
    const parts = data.readUInt16BE(24)
    const header = 26 + parts * 12
    check(
      data.readUInt32BE(0) === 0x00051607 && data.readUInt32BE(4) === 0x00020000 && parts > 0 && header <= size,
      'invalid AppleDouble header'
    )
    for (let i = 26; i < header; i += 12) {
      const begin = data.readUInt32BE(i + 4)
      check(begin >= header && begin + data.readUInt32BE(i + 8) <= size, 'invalid AppleDouble entry')
    }
    offset += size
  }
}
async function directory(file: string) {
  const listing = (await command('zipinfo', ['-l', file], 2048 * 1024)).toString()
  const entries = new Map<string,string>(),
    metadata = [],
    names = new Set()
  const lines = listing.trimEnd().split('\n')
  const count = Number(lines[1]?.match(/number of entries: (\d+)$/)?.[1])
  check(count > 0 && count <= 8000 && lines.length === count + 3, 'unrecognized ZIP')
  let expanded = 0
  for (const line of lines.slice(2, -1)) {
    const fields = line.match(/^([-dl])\S*\s+\S+\s+\S+\s+(\d+)\s+\S+\s+\S+\s+\S+\s+\S+\s+\S+\s+(.+)$/)
    check(fields, 'unexpected ZIP member')
    const [, type, length, member] = fields
    const name = member.replace(/\/$/, '')
    const lower = name.toLowerCase()
    const sidecar = name === '__MACOSX' || name.startsWith('__MACOSX/')
    expanded += Number(length)
    check(expanded <= 1024 * 1024 * 1024, 'oversized package')
    check(
      (sidecar || name === 'Mew.app' || name === 'Mew.app/Contents' || name.startsWith(contents)) &&
        !/[^ -~]|[:\\]/.test(name) &&
        !name.split('/').some(part => ['', '.', '..'].includes(part)) &&
        !names.has(lower),
      'ambiguous archive layout'
    )
    names.add(lower)
    check(type !== 'l' || name.startsWith(contents + 'Frameworks/'), 'linked package asset')
    check(
      !/^mew\.app\/contents\/resources\/(?:app|default_app)\.asar(?:$|[./])/.test(lower),
      'alternate app archive'
    )
    if (lower.startsWith(application.toLowerCase())) check(name.startsWith(application), 'alternate app directory')
    if (sidecar) metadata.push({ name, type, size: Number(length) })
    else entries.set(name, type)
  }
  await verifyMetadata(file, metadata, entries)
  return entries
}
async function verifyArchive(file: string, data: Inventory) {
  const entries = await directory(file)
  async function read(name: string, max = 262144) {
    check(entries.get(name) === '-', 'missing package asset')
    return command('unzip', ['-p', file, name], max)
  }
  check(entries.get(contents + 'MacOS/Mew') === '-', 'wrong executable')
  const version = data.version
  const encoded = await read(contents + 'Info.plist')
  const plist = JSON.parse(
    await new Promise<string>((resolve, reject) => {
      const child = execFile(
        '/usr/bin/plutil',
        ['-convert', 'json', '-o', '-', '--', '-'],
        { timeout: 5000, maxBuffer: 262144 },
        (error, data) => (error ? reject(error) : resolve(data))
      )
      child.stdin!.on('error', reject)
      child.stdin!.end(encoded)
    })
  )
  check(
    plist.CFBundleIdentifier === 'dev.nuanced.mew' &&
      plist.CFBundleName === 'Mew' &&
      plist.CFBundleExecutable === 'Mew' &&
      plist.CFBundleShortVersionString === version &&
      plist.CFBundleVersion === version &&
      !plist.LSUIElement &&
      !plist.LSBackgroundOnly &&
      !plist.MewVerificationOnly &&
      !plist.MewLocalCandidate,
    'bundle identity'
  )
  check((await read(resources + 'REVISION', 100)).toString() === data.revision + '\n', 'source mismatch')
  const inventory = await read(application + 'runtime-files.json', 1024 * 1024)
  check(digest(inventory) === data.runtimeSha256, 'inventory mismatch')
  const files = JSON.parse(inventory.toString()) as Record<string, unknown>
  for (const file of ['loopback.cjs', 'ui/review-project.js', 'ui/review.js', 'ui/review.css'])
    check(!Object.hasOwn(files, file), 'development asset in release')
  for (const [name, type] of entries)
    if (name.startsWith(application) && type !== 'd') {
      const relative = name.slice(application.length)
      check(relative === 'runtime-files.json' || Object.hasOwn(files, relative), 'unexpected app file')
    }
  for (const [name, hash] of Object.entries(files))
    check(
      /^[\w./@+-]+$/.test(name) && entries.get(application + name) === '-' && sha256(hash),
      'incomplete runtime'
    )
  async function asset(name: string, max?: number) {
    const bytes = await read(application + name, max)
    check(digest(bytes) === files[name], 'changed runtime asset')
    return bytes
  }
  const pkg = JSON.parse((await asset('package.json')).toString()) as Record<string,unknown>
  check(
    pkg.name === 'mew' &&
      pkg.verificationOnly === false &&
      pkg.localOnly === false &&
      pkg.version === version &&
      pkg.main === 'boot.cjs' &&
      pkg.revision === data.revision &&
      pkg.componentRevision === data.componentRevision &&
      pkg.componentVersion === data.componentVersion &&
      pkg.renderer === 'shared' &&
      pkg.rendererGeneration === data.rendererGeneration,
    'wrong package'
  )
  const ui = JSON.parse((await asset('components.json')).toString()) as Record<string,unknown>
  check(
    componentSource(ui, data.componentRevision) &&
      ui.package.version === pkg.componentVersion &&
      ui.revision === pkg.revision &&
      ui.js === files['ui/components.js'] &&
      ui.css === files['ui/components.css'],
    'unverified UI source'
  )
  const page = (await asset('ui/index.html')).toString()
  check(
    page.includes('<script type="module" src="components.js"></script>') &&
      page.includes('<link rel="stylesheet" href="components.css">') &&
      page.includes('<script defer src="sessions.js"></script>') &&
      page.includes('<link rel="stylesheet" href="sessions.css">') &&
      page.includes('<script defer src="run-review.js"></script>') &&
      page.includes('<link rel="stylesheet" href="run-review.css">') &&
      !/id="(?:composer|prompt|feed|messages)"/.test(page),
    'wrong renderer entry'
  )
  for (const name of [
    'boot.cjs',
    'main.cjs',
    'preload.cjs',
    'runtime.cjs',
    'preferences.cjs',
    'home.cjs',
    'local.cjs', 'activity.cjs', 'thread-engine.cjs', 'thread-events.cjs', 'runner-turns.cjs',
    'cloud.cjs',
    'writing.cjs',
    'worktrees.cjs',
    'automations.cjs',
    'schedule.cjs',
    'priorities.cjs',
    'LICENSE',
    'ui/usage.js',
    'ui/mark.png',
    'ui/theme.css',
    'ui/welcome.css',
    'ui/passages.js',
    'ui/app.js',
    'ui/home.js',
    'ui/writing.js',
    'release.cjs',
    'channel.cjs',
    'updater.cjs',
    'ui/components.js',
    'ui/components.css',
    'ui/host.js',
    'ui/style.css',
    'ui/drafts.js',
    'ui/threads.js',
    'ui/sessions.js',
    'ui/sessions.css',
    'ui/run-review.js',
    'ui/run-review.css',
    'ui/panels.js',
    'notices/ui-LICENSE',
    'notices/THIRD_PARTY_NOTICES.md',
    'notices/THIRD_PARTY_NOTICES.txt',
    'notices/licenses.json'
  ])
    check(Object.hasOwn(files, name), 'incomplete runtime')
  for (const name of Object.keys(files)) {
    if (!['package.json', 'components.json', 'ui/index.html'].includes(name)) await asset(name, 32 * 1024 * 1024)
  }
}
module.exports = { eligible, componentSource, verifyArchive }
export type Channel = {eligible: typeof eligible, componentSource: typeof componentSource, verifyArchive: typeof verifyArchive}
