// Only these committed files belong to the public app.
const { execFileSync }: typeof import('node:child_process') = require('node:child_process')
const fs: typeof import('node:fs') = require('node:fs')
const path: typeof import('node:path') = require('node:path')
const { createHash }: typeof import('node:crypto') = require('node:crypto')
const { versionParts }: import('../release.cts').Release = require('../release.cts')
const { source, compile }: import('./compile.cts').Compile = require('./compile.cts')
const scripts = ['usage.js', 'app.js', 'work.js', 'home.js', 'passages.js', 'writing.js']
const files = [
  'LICENSE', 'package.json', 'main.cjs', 'local.cjs', 'activity.cjs', 'thread-engine.cjs', 'thread-events.cjs', 'runner-turns.cjs', 'home.cjs', 'priorities.cjs',
  'worktrees.cjs', 'automations.cjs', 'schedule.cjs', 'writing.cjs', 'preload.cjs',
  'cloud.cjs', 'release.cjs', 'updater.cjs',
  'ui/index.html', 'ui/mark.png', 'ui/style.css', 'ui/theme.css', 'ui/welcome.css',
  ...scripts.map(name => 'ui/' + name)
]
function standalone(resources: string, revision: string, version: string, renderer: string, write = false) {
  if (renderer !== 'standalone') throw Error('Public packaging requires MEW_RENDERER=standalone')
  versionParts(version)
  const git = (...args: string[]) => execFileSync('git', args, { maxBuffer: 16 * 1024 * 1024, cwd: path.join(__dirname, '..') })
  if (!/^[a-f0-9]{40}$/.test(revision)) throw Error('Expected full commit ID')
  const ui = git('ls-tree', '-r', '--name-only', '-z', revision, 'ui').toString().split('\0').filter(Boolean)
  if (JSON.stringify(ui) !== JSON.stringify(files.filter(f => f.startsWith('ui/')).map(source).sort()))
    throw Error('Review the standalone UI file list before packaging')
  const app = path.join(resources, 'app')
  for (const name of ['app.asar', 'default_app.asar']) {
    if (fs.lstatSync(path.join(resources, name), { throwIfNoEntry: false })) throw Error('Unexpected ' + name)
  }
  if (write) {
    fs.mkdirSync(app)
    fs.mkdirSync(path.join(app, 'ui'))
  }
  for (const folder of [app, path.join(app, 'ui')]) {
    if (!fs.lstatSync(folder).isDirectory()) throw Error('Expected a package directory')
  }
  const hash = createHash('sha256')
  function check(name: string, bytes: Buffer) {
    const target = path.join(resources, name)
    if (write) fs.writeFileSync(target, bytes, { flag: 'wx' })
    if (!fs.lstatSync(target).isFile() || !fs.readFileSync(target).equals(bytes))
      throw Error('Package mismatch in ' + name)
    hash.update(name + '\0' + bytes.length + '\0').update(bytes)
  }
  check('REVISION', Buffer.from(revision + '\n'))
  check('Mew.icns', git('show', revision + ':assets/Mew.icns'))
  for (const file of files) {
    let bytes = compile(source(file), git('show', revision + ':' + source(file)))
    if (file === 'ui/index.html') {
      const tags = bytes.toString().match(/<script\b[^>]*>/gi)
      if (JSON.stringify(tags) !== JSON.stringify(scripts.map(name => `<script src="${name}">`)))
        throw Error('Review the standalone renderer entry points')
    }
    if (file === 'package.json') bytes = Buffer.from(JSON.stringify({ ...JSON.parse(bytes.toString()), version }, null, 2) + '\n')
    check('app/' + file, bytes)
  }
  for (const dir of ['', 'ui']) {
    const folder = path.join(app, dir)
    const names = dir ? files.filter(f => f.startsWith('ui/')).map(f => f.slice(3)) : [...files.filter(f => !f.includes('/')), 'ui']
    if (fs.readdirSync(folder).sort().join('\0') !== names.sort().join('\0'))
      throw Error('Unexpected package contents')
  }
  return { renderer, revision, version, sha256: hash.digest('hex') }
}
module.exports = { standalone }
if (require.main === module) {
  console.log(JSON.stringify(standalone(process.argv[2], process.argv[3], process.argv[4], process.env.MEW_RENDERER ?? 'standalone', true)))
}
export type Standalone = { standalone: typeof standalone }
