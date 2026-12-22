// Verify the complete Mac bundle against a fresh assembly before executing it.
// No user profile, desktop activation, code signing or update service is needed.
const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const fs: typeof import('node:fs') = require('node:fs')
const path: typeof import('node:path') = require('node:path')
const { execFileSync, spawnSync }: typeof import('node:child_process') = require('node:child_process')
const {
  assemble,
  localOnly,
  verificationOnly,
  candidateVersion: version,
  destination
}: import('../tools/shared.cts').Shared = require('../tools/shared.cts')
const { pin, sha, inventory }: import('../tools/ui.cts').Ui = require('../tools/ui.cts')
const { componentSource, verifyArchive }: import('../channel.cts').Channel = require('../channel.cts')
const { compile, source }: import('../tools/compile.cts').Compile = require('../tools/compile.cts')
const root = path.resolve(__dirname, '..')
const out = path.join(root, 'out')
const inspectOnly = process.argv[2] === '--inspect-only'
const bundle = path.resolve(process.argv[inspectOnly ? 3 : 2] || path.join(root, destination, 'Mew.app'))
type Report = ReturnType<typeof assemble>
const read = (...parts: string[]) => fs.readFileSync(path.join(...parts))
const json = (...parts: string[]) => JSON.parse(read(...parts).toString()) as unknown

// Include executable bits and framework link destinations. Timestamps, uid and xattrs vary by Mac.
function contents(folder: string) {
  const rows: [string, string | number, string][] = []
  function walk(relative: string) {
    const dir = path.join(folder, relative)
    for (const entry of fs.readdirSync(dir).sort()) {
      const name = path.posix.join(relative, entry)
      const file = path.join(folder, name)
      const stat = fs.lstatSync(file)
      if (stat.isDirectory()) walk(name)
      else if (stat.isSymbolicLink()) rows.push([name, 'link', fs.readlinkSync(file)])
      else {
        assert(stat.isFile(), 'Unexpected bundle entry')
        rows.push([name, stat.mode & 0o111, sha(read(file))])
      }
    }
  }
  walk('')
  return { entries: rows.length, bundleSha256: sha(JSON.stringify(rows)) }
}

function inspect(report: Report) {
  const info = path.join(bundle, 'Contents')
  const resources = path.join(info, 'Resources')
  const app = path.join(resources, 'app')
  const plist = JSON.parse(
    execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path.join(info, 'Info.plist')]).toString()
  )
  for (const [key, value] of Object.entries({
    CFBundleName: 'Mew',
    CFBundleDisplayName: 'Mew',
    CFBundleExecutable: 'Mew',
    CFBundleIdentifier: 'dev.nuanced.mew',
    CFBundleIconFile: 'Mew.icns',
    CFBundleVersion: version,
    CFBundleShortVersionString: version
  }))
    assert.equal(plist[key], value, key)
  assert(!('LSUIElement' in plist || 'LSBackgroundOnly' in plist))
  const executable = path.join(info, 'MacOS/Mew')
  assert.equal(execFileSync('/usr/bin/lipo', ['-archs', executable], { encoding: 'utf8' }).trim(), 'arm64')
  for (const name of ['LICENSE', 'LICENSES.chromium.html']) assert(read(resources, name).length)
  assert.equal(read(resources, 'REVISION').toString(), report.revision + '\n')
  const pkg = json(app, 'package.json') as Report & {main:string}
  assert.equal(pkg.renderer, 'shared')
  assert.equal(pkg.main, 'boot.cjs')
  assert.equal(pkg.localOnly, localOnly)
  assert.equal(pkg.verificationOnly, verificationOnly)
  assert.equal(plist.MewVerificationOnly, verificationOnly ? true : undefined)
  assert.equal(plist.MewLocalCandidate, localOnly ? true : undefined)
  if (!localOnly && !verificationOnly) {
    assert.equal(pkg.version, require('../package.json').version)
    assert.equal(pkg.version, require('../package-lock.json').packages[''].version)
    assert(require('../release.cts').newer(pkg.version, '0.1.3'))
    assert.equal(pkg.rendererGeneration, 1)
  }
  assert.equal(pkg.componentRevision, pin.revision)
  assert.equal(pkg.componentVersion, pin.version)
  assert.equal(pkg.revision, report.revision)
  assert.equal(pkg.version, version)
  const files = inventory(app, ['runtime-files.json'])
  assert.deepEqual(files, json(app, 'runtime-files.json'))
  assert.equal(sha(read(app, 'runtime-files.json')), report.runtimeSha256)
  for (const name of ['loopback.cjs', 'ui/review-project.js', 'ui/review.js', 'ui/review.css'])
    assert.equal(Object.hasOwn(files, name), localOnly, name)
  for (const name of ['local.cjs', 'activity.cjs', 'thread-events.cjs', 'runner-turns.cjs', 'thread-engine.cjs', 'cloud.cjs', 'main.cjs', 'preferences.cjs'])
    assert.equal(files[name], sha(compile(source(name), read(root, source(name)))), name)
  for (const name of ['sessions.js', 'sessions.css', 'run-review.js', 'run-review.css'])
    assert.equal(files['ui/' + name], sha(compile(source('shared/' + name), read(root, source('shared/' + name)))), name)
  const receipt = json(app, 'components.json') as {package: unknown, js:string, css:string, modules: import('../tools/ui.cts').Notice[]}
  assert.deepEqual(receipt.package, pin)
  assert(componentSource(receipt, pin.revision))
  assert.equal(receipt.js, files['ui/components.js'])
  assert.equal(receipt.css, files['ui/components.css'])
  const licenses = json(app, 'notices/licenses.json') as import('../tools/ui.cts').Notice[]
  assert.equal(licenses.length, pin.notices)
  for (const module of receipt.modules) {
    assert(
      licenses.some(
        item =>
          item.name === module.name &&
          item.version === module.version &&
          item.license === module.license &&
          item.notices.length
      )
    )
  }
  const html = read(app, 'ui/index.html').toString()
  assert.match(html, /script-src 'self'; style-src 'self' 'nonce-__EDITOR_NONCE__';/)
  assert.match(html, /connect-src 'none'/)
  assert.doesNotMatch(html, /unsafe-inline|unsafe-eval|id="(?:composer|prompt|feed|messages)"/)
  for (const name of Object.keys(files)) {
    assert.doesNotMatch(name, /node_modules|\.map$|ui\/work\.js$|(?:^|\/)(?:test|tools|src)\//)
    if (/\.(?:css|html|m?js|cjs)$/.test(name)) {
      const source = read(app, name).toString()
      assert(!source.includes(root), 'Embedded build path')
      // The main-process channel guard names the packages it rejects.
      if (name.startsWith('ui/')) assert(!source.includes('layout-base'), 'Unexpected diagram dependency')
    }
  }
  return {
    identifier: plist.CFBundleIdentifier,
    executableSha256: sha(read(executable)),
    notices: licenses.length
  }
}

function launch(app: string, temp: string, failure?: RegExp, extra: string[] = []) {
  const home = fs.mkdtempSync(path.join(temp, 'profile-'))
  const args = [
    '--verify-shared',
    ...extra,
    '--noerrdialogs',
    '--disable-gpu',
    '--disable-background-networking',
    '--use-mock-keychain',
    '--user-data-dir=' + path.join(home, 'initial')
  ]
  const run = spawnSync(path.join(app, 'Contents/MacOS/Mew'), args, {
    cwd: home,
    encoding: 'utf8',
    timeout: 38000,
    killSignal: 'SIGKILL',
    env: { PATH: '/usr/bin:/bin', HOME: home, CFFIXED_USER_HOME: home, TMPDIR: home + '/' }
  })
  if (run.error) throw run.error
  if (failure) {
    assert.equal(run.status, 4, 'Invalid bundle reached startup')
    assert.match(run.stderr, failure)
    assert(!run.stdout.includes('"startup"'))
    return
  }
  assert.equal(run.status, 0, 'Hidden startup failed')
  const result = JSON.parse(run.stdout.trim().split('\n').at(-1)!)
  for (const key of [
    'preload',
    'startup',
    'mode',
    'signedOut',
    'readyToSignIn',
    'isolated',
    'renderer',
    'styles',
    'noFallback',
    'nonce',
    'host',
    'sessions',
    'sessionDirectory',
    'sessionReview',
    'releaseAssets',
    'packaged',
    'hidden',
    'disposable',
    'profileGuard',
    'profileLocation',
    'freshDocumentNonce',
    'noErrors'
  ])
    assert.equal(result[key], true, key)
  return result
}

function exercise(second: string, temp: string, actual: ReturnType<typeof contents>) {
  const startup = launch(bundle, temp)
  if (!localOnly) launch(second, temp, /require a local build/, ['--local-sessions'])
  const ui = path.join(second, 'Contents/Resources/app/ui')
  const script = path.join(ui, 'components.js')
  const bytes = read(script)
  fs.appendFileSync(script, '\n')
  launch(second, temp, /package is incomplete/)
  fs.writeFileSync(script, bytes)
  const css = path.join(ui, 'components.css')
  fs.renameSync(css, path.join(temp, 'components.css'))
  launch(second, temp, /Missing runtime file/)
  fs.renameSync(path.join(temp, 'components.css'), css)
  assert.deepEqual(contents(second), actual)
  assert.deepEqual(launch(second, temp), startup)
  const { signOut }: import('./signout.cts').SignOut = require('./signout.cts')
  return {
    startup,
    signOutVerified: !localOnly && !verificationOnly && signOut(temp),
    localFlagRejected: !localOnly,
    changedScriptRejected: true,
    missingStylesRejected: true,
    restored: true
  }
}

async function checkUpdate(temp: string, report: Report) {
  if (localOnly || verificationOnly) return {}
  const zip = path.join(temp, 'Mew-mac-arm64.zip')
  execFileSync('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', bundle, zip])
  await verifyArchive(zip, report)
  const orphan = '__MACOSX/._Other.app'
  fs.mkdirSync(path.join(temp, '__MACOSX'))
  fs.writeFileSync(path.join(temp, orphan), Buffer.alloc(163))
  execFileSync('/usr/bin/zip', ['-q', zip, orphan], { cwd: temp })
  await assert.rejects(verifyArchive(zip, report), /invalid metadata sidecar/)
  return { archiveVerified: true, orphanRejected: true }
}

async function verify() {
  assert.equal(fs.realpathSync(bundle), bundle)
  assert(bundle.startsWith(out + path.sep), 'Use a staged build in this checkout')
  const temp = fs.mkdtempSync(path.join(out, '.verify-'))
  try {
    const fresh = path.join(temp, 'assembly')
    const report = assemble(path.join(out, 'ui-source'), fresh, version)
    const second = path.join(fresh, 'Mew.app')
    const actual = contents(bundle)
    assert.deepEqual(actual, contents(second), 'Packaged Mac files differ from the clean rebuild')
    const identity = inspect(report)
    const update = await checkUpdate(temp, report)
    if (verificationOnly && !inspectOnly) {
      const { continuity }: import('./fixtures/continuity.cts').Continuity = require('./fixtures/continuity.cts')
      const profile = fs.mkdtempSync(path.join(temp, 'continuity-'))
      await continuity(profile, path.join(bundle, 'Contents/Resources/app'), report.rendererGeneration)
    }
    const checks = inspectOnly ? { launchSkipped: true } : exercise(second, temp, actual)
    console.log(JSON.stringify({ ...report, ...actual, ...identity, ...update, ...checks }, null, 2))
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }
}

verify().catch(error => {
  console.error(error)
  process.exitCode = 1
})
