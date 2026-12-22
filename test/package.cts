if ((process.env.MEW_RENDERER ?? 'shared') === 'shared') {
  require('./shared-package.cts')
} else {
if (process.env.MEW_RENDERER !== 'standalone') throw Error('Unknown Mew renderer')

const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const { execFileSync }: typeof import('node:child_process') = require('node:child_process')
const path: typeof import('node:path') = require('node:path')

const bundle = path.resolve(process.argv[2] || 'out/Mew-darwin-arm64/Mew.app')
const contents = path.join(bundle, 'Contents')
const resources = path.join(contents, 'Resources')
const app = path.join(resources, 'app')
const version = process.env.MEW_RELEASE_VERSION ?? require('../package.json').version
const run = (cmd: string, ...args: string[]) => execFileSync(cmd, args, { encoding: 'utf8' }).trim()
run('codesign', '--verify', '--deep', '--strict', bundle)
assert.equal(run('lipo', '-archs', path.join(contents, 'MacOS/Mew')), 'arm64')
for (const [key, value] of Object.entries({
  CFBundleName: 'Mew', CFBundleDisplayName: 'Mew', CFBundleExecutable: 'Mew',
  CFBundleIdentifier: 'dev.nuanced.mew', CFBundleIconFile: 'Mew.icns',
  CFBundleVersion: version, CFBundleShortVersionString: version
})) assert.equal(run('plutil', '-extract', key, 'raw', '-o', '-', path.join(contents, 'Info.plist')), value)
const { standalone }: import('../tools/standalone.cts').Standalone = require('../tools/standalone.cts')
console.log(standalone(resources, run('git', 'rev-parse', 'HEAD'), version, process.env.MEW_RENDERER ?? 'standalone'))

require('./profile.cts').migration(app).then(() => {
  console.log('Verified arm64 package, version, modules and synthetic session continuity', version)
}).catch((error: unknown) => { console.error(error); process.exitCode = 1 })
}
