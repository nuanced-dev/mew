// Launch the local development app. Never substitute the standalone UI for a missing build.
const fs: typeof import('node:fs') = require('node:fs')
const path: typeof import('node:path') = require('node:path')
const { spawnSync }: typeof import('node:child_process') = require('node:child_process')
const root = path.resolve(__dirname, '..')
const renderer = process.env.MEW_RENDERER ?? 'shared'
let program: string, args: string[]
if (renderer === 'standalone') {
  require('./build.cts')
  program = require('electron')
  args = [path.join(root, 'out/build')]
} else if (renderer === 'shared') {
  const contents = path.join(root, 'out/local-mac/Mew.app/Contents')
  const entry = path.join(contents, 'Resources/app/package.json')
  if (!fs.existsSync(entry)) throw Error('Build the local shared app first. See tools/shared.md.')
  const pkg = JSON.parse(fs.readFileSync(entry, 'utf8')) as Record<string, unknown>
  if (pkg.renderer !== 'shared' || pkg.localOnly !== true || pkg.verificationOnly !== false || pkg.main !== 'boot.cjs')
    throw Error('Expected the local shared build')
  program = path.join(contents, 'MacOS/Mew')
  args = []
} else throw Error('Unknown Mew renderer')
const result = spawnSync(program, [...args, ...process.argv.slice(2)], { cwd: root, stdio: 'inherit' })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
