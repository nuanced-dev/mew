// Assemble the shared Mac product for release staging, local use or verification. No signing, installation or release.
const fs: typeof import('node:fs') = require('node:fs')
const path: typeof import('node:path') = require('node:path')
const { execFileSync }: typeof import('node:child_process') = require('node:child_process')
const { pin, sha, inventory }: import('./ui.cts').Ui = require('./ui.cts')
const { bundle }: import('./bundle.cts').Bundle = require('./bundle.cts')
const { versionParts }: import('../release.cts').Release = require('../release.cts')
const { source, compile }: import('./compile.cts').Compile = require('./compile.cts')
const root = path.resolve(__dirname, '..')
const electron = { version: '45.8.2', sha256: '4b70082b29acbb746d1a0d4f20290ca7f988f2c07a29a2082b2b3b88bac79b1e' }
const localOnly = process.env.MEW_LOCAL_VERSION !== undefined
const verificationOnly = process.env.MEW_VERIFICATION_VERSION !== undefined
const release = process.env.MEW_RELEASE_VERSION !== undefined
const candidateVersion =
  process.env.MEW_RELEASE_VERSION ?? process.env.MEW_LOCAL_VERSION ?? process.env.MEW_VERIFICATION_VERSION
const destination = release ? 'out/Mew-darwin-arm64' : localOnly ? 'out/local-mac' : 'out/shared-mac'
const host = ['boot.cjs', 'runtime.cjs']
const renderer = [
  'index.html', 'style.css', 'drafts.js', 'host.js', 'panels.js', 'threads.js',
  'sessions.js', 'sessions.css', 'run-review.js', 'run-review.css'
]
const examples = ['review-project.js', 'review.js', 'review.css']
const common = [
  'LICENSE',
  'main.cjs',
  'preferences.cjs',
  'channel.cjs',
  'local.cjs', 'activity.cjs', 'thread-engine.cjs', 'thread-events.cjs', 'runner-turns.cjs',
  'home.cjs',
  'priorities.cjs',
  'worktrees.cjs',
  'automations.cjs',
  'schedule.cjs',
  'writing.cjs',
  'preload.cjs',
  'cloud.cjs',
  'release.cjs',
  'updater.cjs',
  'ui/mark.png',
  'ui/theme.css',
  'ui/welcome.css',
  'ui/usage.js',
  'ui/app.js',
  'ui/home.js',
  'ui/passages.js',
  'ui/writing.js'
]
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, maxBuffer: 16 * 1024 * 1024 })
const read = (revision: string, file: string) => git('show', revision + ':' + file)
const write = (file: string, bytes: string | Buffer) => fs.writeFileSync(file, bytes, { flag: 'wx' })
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'

function checkSource(revision: string) {
  if (!/^[0-9a-f]{40}$/.test(revision) || git('rev-parse', 'HEAD').toString().trim() !== revision)
    throw Error('Use an exact Mew checkout')
  git('diff', '--quiet', revision, '--')
  for (const name of [
    'tools/compile.cts',
    'tools/shared.cts',
    'tools/ui.cts',
    'tools/ui.lock.json',
    'tools/bundle.cts',
    'tools/no-diagrams.ts'
  ]) {
    if (!read(revision, name).equals(fs.readFileSync(path.join(root, name))))
      throw Error('Use committed packaging tools')
  }
  const expected = [...host, ...renderer, ...examples, 'components.tsx', 'loopback.cjs'].map(f => source('shared/' + f)).sort()
  const actual = git('ls-tree', '-r', '--name-only', '-z', revision, 'shared')
    .toString()
    .split('\0')
    .filter(Boolean)
  if (JSON.stringify(expected) !== JSON.stringify(actual)) throw Error('Review the shared renderer file list')
  if (process.versions.node !== pin.tools.node) throw Error('Use Node ' + pin.tools.node)
}

function payload(resources: string, dir: string, stage: string, revision: string, version: string) {
  const app = path.join(resources, 'app')
  fs.mkdirSync(app)
  fs.mkdirSync(path.join(app, 'ui'))
  for (const name of common) write(path.join(app, name), compile(source(name), read(revision, source(name))))
  for (const name of localOnly ? [...host, 'loopback.cjs'] : host) write(path.join(app, name), compile(source('shared/' + name), read(revision, source('shared/' + name))))
  for (const name of localOnly ? [...renderer, ...examples] : renderer)
    write(path.join(app, 'ui', name), compile(source('shared/' + name), read(revision, source('shared/' + name))))
  const {
    name,
    productName,
    license,
    devDependencies,
    version: declared
  } = JSON.parse(read(revision, 'package.json').toString()) as typeof import('../package.json')
  if (release && (declared !== version || JSON.parse(read(revision, 'package-lock.json').toString()).version !== version))
    throw Error('The release version must match both committed package manifests')
  if (devDependencies.electron !== electron.version) throw Error('Review the pinned Electron archive')
  const pkg = {
    name,
    productName,
    version,
    license,
    private: true,
    main: 'boot.cjs',
    renderer: 'shared',
    rendererGeneration: 1,
    revision,
    componentRevision: pin.revision,
    componentVersion: pin.version,
    verificationOnly,
    localOnly
  }
  write(path.join(app, 'package.json'), json(pkg))
  const receipt = bundle(dir, stage, read(revision, 'shared/components.tsx').toString(), app, revision)
  write(path.join(app, 'components.json'), json(receipt))
  const files = inventory(app)
  for (const name of Object.keys(files)) {
    if (
      name.endsWith('.cjs') ||
      (name.endsWith('.js') && !name.includes('/chunks/') && name !== 'ui/components.js')
    )
      execFileSync(process.execPath, ['--check', path.join(app, name)])
  }
  const manifest = json(files)
  write(path.join(app, 'runtime-files.json'), manifest)
  write(path.join(resources, 'REVISION'), revision + '\n')
  write(path.join(resources, 'Mew.icns'), read(revision, 'assets/Mew.icns'))
  return {
    ...pkg,
    electron,
    runtimeSha256: sha(manifest),
    files: Object.keys(files).length,
    rendererSha256: receipt.js,
    styleSha256: receipt.css,
    modules: receipt.modules.length
  }
}

function shell(stage: string, version: string) {
  const source = process.env.MEW_ELECTRON_ARCHIVE || path.join(stage, 'electron.zip')
  if (!process.env.MEW_ELECTRON_ARCHIVE) {
    const url =
      'https://github.com/electron/electron/releases/download/v' +
      electron.version +
      '/electron-v' +
      electron.version +
      '-darwin-arm64.zip'
    execFileSync('curl', [
      '--disable',
      '--fail',
      '--location',
      '--proto',
      '=https',
      '--show-error',
      '--silent',
      '--max-time',
      '180',
      '--max-filesize',
      '268435456',
      '--output',
      source,
      url
    ])
  }
  if (sha(fs.readFileSync(source)) !== electron.sha256) throw Error('Electron archive digest mismatch')
  execFileSync('/usr/bin/ditto', ['-xk', source, stage])
  const contents = path.join(stage, 'Electron.app/Contents')
  const resources = path.join(contents, 'Resources')
  const executable = path.join(contents, 'MacOS/Electron')
  if (
    fs.readFileSync(path.join(stage, 'version'), 'utf8').trim() !== electron.version ||
    execFileSync('/usr/bin/lipo', ['-archs', executable]).toString().trim() !== 'arm64'
  )
    throw Error('Unexpected runtime')
  fs.renameSync(executable, path.join(contents, 'MacOS/Mew'))
  for (const name of ['default_app.asar', 'electron.icns']) fs.unlinkSync(path.join(resources, name))
  for (const name of fs.readdirSync(stage).filter(f => f.startsWith('LICENSE')))
    fs.copyFileSync(path.join(stage, name), path.join(resources, name), fs.constants.COPYFILE_EXCL)
  const plist = path.join(contents, 'Info.plist')
  const change = (...args: string[]) => execFileSync('/usr/bin/plutil', [...args, plist])
  for (const [key, value] of Object.entries({
    CFBundleName: 'Mew',
    CFBundleDisplayName: 'Mew',
    CFBundleExecutable: 'Mew',
    CFBundleIdentifier: 'dev.nuanced.mew',
    CFBundleIconFile: 'Mew.icns',
    CFBundleShortVersionString: version,
    CFBundleVersion: version
  }))
    change('-replace', key, '-string', value)
  const properties = JSON.parse(change('-convert', 'json', '-o', '-').toString())
  for (const key of ['LSUIElement', 'LSBackgroundOnly']) if (key in properties) change('-remove', key)
  if (!release) change('-insert', localOnly ? 'MewLocalCandidate' : 'MewVerificationOnly', '-bool', 'YES')
  change('-lint')
  return resources
}

function assemble(dir: string, output: string, version?: string) {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') throw Error('Use an Apple silicon Mac')
  if ((process.env.MEW_RENDERER ?? 'shared') !== 'shared') throw Error('Use the shared renderer')
  if (!version || version !== candidateVersion || [release, localOnly, verificationOnly].filter(Boolean).length !== 1)
    throw Error('Specify exactly one release, local or verification version')
  versionParts(version)
  const revision = git('rev-parse', 'HEAD').toString().trim()
  checkSource(revision)
  if (fs.lstatSync(output, { throwIfNoEntry: false })) throw Error('Choose a fresh destination')
  if (!output.startsWith(path.join(root, 'out') + path.sep)) throw Error('Use a worktree output under out/')
  fs.mkdirSync(path.dirname(output), { recursive: true })
  if (
    !fs.realpathSync(path.dirname(output)).startsWith(root + path.sep) ||
    !output.startsWith(path.join(root, 'out') + path.sep)
  )
    throw Error('Use a worktree output under out/')
  const stage = fs.mkdtempSync(path.join(path.dirname(output), '.mew-shared-'))
  try {
    const resources = shell(stage, version)
    const report = payload(resources, dir, stage, revision, version)
    checkSource(revision)
    fs.mkdirSync(output)
    fs.renameSync(path.join(stage, 'Electron.app'), path.join(output, 'Mew.app'))
    return report
  } finally {
    fs.rmSync(stage, { recursive: true, force: true })
  }
}

if (require.main === module) {
  const dir = path.resolve(root, 'out/ui-source')
  const output = path.resolve(root, process.argv[2] || destination)
  console.log(JSON.stringify(assemble(dir, output, candidateVersion), null, 2))
}
module.exports = { assemble, localOnly, verificationOnly, candidateVersion, destination }
export type Shared = { assemble: typeof assemble, localOnly: typeof localOnly, verificationOnly: typeof verificationOnly, candidateVersion: typeof candidateVersion, destination: typeof destination }
