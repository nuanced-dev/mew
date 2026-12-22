const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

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

require('./profile.cjs').migration(app).then(() => {
  console.log('Verified arm64 package, version, modules and synthetic session continuity', version)
}).catch(error => { console.error(error); process.exitCode = 1 })
