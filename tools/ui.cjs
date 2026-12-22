// Pin the browser library independently of Mew's standalone dependencies.
const fs = require('node:fs')
const path = require('node:path')
const { gunzipSync } = require('node:zlib')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const pin = require('./ui.lock.json')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const read = (dir, name) => fs.readFileSync(path.join(dir, name))
const json = (dir, name) => JSON.parse(read(dir, name))

function inventory(root, ignore = []) {
  const files = {}
  function walk(dir) {
    if (!fs.lstatSync(path.join(root, dir)).isDirectory()) throw Error('Expected a real directory')
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const name = path.posix.join(dir, entry.name)
      if (ignore.includes(name)) continue
      if (entry.isDirectory()) walk(name)
      else if (entry.isFile()) files[name] = sha(read(root, name))
      else throw Error('Unexpected link or special file in ' + name)
    }
  }
  walk('')
  return Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}

function verifySource(dir) {
  const tree = inventory(dir, ['dist', 'node_modules'])
  if (sha(JSON.stringify(tree)) !== pin.sourceSha256 || tree['package-lock.json'] !== pin.lockSha256)
    throw Error('UI source or dependency lock mismatch')
  const pkg = json(dir, 'package.json')
  if (
    pkg.name !== pin.name ||
    pkg.version !== pin.version ||
    pkg.license !== pin.license ||
    pkg.repository !== 'github:nuanced-dev/ui' ||
    !pkg.private ||
    !tree.LICENSE ||
    !tree['THIRD_PARTY_NOTICES.md']
  )
    throw Error('Unexpected UI package or notices')
  const { packages } = json(dir, 'package-lock.json')
  for (const [name, item] of Object.entries(packages)) {
    if (
      name &&
      (!item.resolved?.startsWith('https://registry.npmjs.org/') || !item.integrity?.startsWith('sha512-'))
    )
      throw Error('Unpinned UI dependency')
  }
  for (const name of ['react', 'react-dom', 'esbuild']) {
    if (packages['node_modules/' + name]?.version !== pin.tools[name]) throw Error('Unexpected ' + name)
  }
}

function fetchSource(dir) {
  if (!/^[a-f0-9]{40}$/.test(pin.revision)) throw Error('Pin a full public UI commit')
  fs.mkdirSync(path.dirname(dir), { recursive: true })
  const stage = fs.mkdtempSync(path.join(path.dirname(dir), '.mew-ui-'))
  try {
    const archive = path.join(stage, 'source.tar.gz')
    const source = path.join(stage, 'ui')
    fs.mkdirSync(source)
    const url = 'https://codeload.github.com/nuanced-dev/ui/tar.gz/' + pin.revision
    execFileSync('curl', [
      '--disable',
      '--fail',
      '--silent',
      '--show-error',
      '--max-time',
      '90',
      '--max-filesize',
      '16777216',
      '--output',
      archive,
      url
    ])
    if (sha(fs.readFileSync(archive)) !== pin.archiveSha256) throw Error('Unexpected public UI archive')
    execFileSync('tar', ['-xzf', archive, '--strip-components=1', '-C', source])
    verifySource(source)
    if (fs.lstatSync(dir, { throwIfNoEntry: false })) throw Error('Use a new UI source directory')
    fs.renameSync(source, dir)
  } finally {
    fs.rmSync(stage, { recursive: true, force: true })
  }
}

function verifyBuild(dir) {
  verifySource(dir)
  const dist = inventory(path.join(dir, 'dist'))
  if (sha(JSON.stringify(dist)) !== pin.outputSha256) throw Error('Rebuild the approved UI package')
  for (const file of ['index.js', 'style.css', 'licenses.json', 'THIRD_PARTY_NOTICES.txt'])
    if (!dist[file]) throw Error('Missing UI output ' + file)
  const licenses = json(dir, 'dist/licenses.json')
  if (licenses.length !== pin.notices || licenses.some(entry => !entry.license || !entry.notices?.length))
    throw Error('Incomplete UI notices')
  return dist
}

// Consume only files present in the GitHub package's published npm pack allowlist.
function unpack(dir, stage) {
  const dist = verifyBuild(dir)
  // npm records file modes. Normalize only disposable copies of the approved public entries.
  const input = fs.mkdtempSync(path.join(stage, 'pack-'))
  const names = [
    'package.json',
    'README.md',
    'LICENSE',
    'THIRD_PARTY_NOTICES.md',
    ...Object.keys(dist).map(f => 'dist/' + f)
  ]
  for (const name of names) {
    const file = path.join(input, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.copyFileSync(path.join(dir, name), file, fs.constants.COPYFILE_EXCL)
    fs.chmodSync(file, 0o644)
  }
  const pkg = path.join(stage, 'package')
  const packed = execFileSync(
    'npm',
    ['pack', '--ignore-scripts', '--offline', '--json', '--pack-destination', stage],
    {
      cwd: input,
      env: environment()
    }
  )
  const archive = path.join(stage, 'nuanced-ui-' + pin.version + '.tgz')
  // Node builds can use different zlib implementations. Pin every tar byte,
  // including file modes and headers, and extract exactly the verified bytes.
  const tar = gunzipSync(fs.readFileSync(archive), { maxOutputLength: 16 * 1024 * 1024 })
  const [entry] = JSON.parse(packed)
  if (
    entry.name !== pin.name ||
    entry.version !== pin.version ||
    entry.bundled?.length ||
    entry.files.length !== names.length ||
    entry.files.some(file => file.mode !== 0o644 || !names.includes(file.path)) ||
    sha(tar) !== pin.packSha256
  )
    throw Error('Unexpected UI tarball')
  execFileSync('tar', ['-xf', '-', '-C', stage], { input: tar })
  if (sha(JSON.stringify(inventory(pkg))) !== pin.packageSha256) throw Error('UI package inventory changed')
  return pkg
}

function environment() {
  return {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    npm_config_userconfig: '/dev/null',
    npm_config_offline: 'true',
    npm_config_update_notifier: 'false'
  }
}

function build(dir) {
  verifySource(dir)
  if (
    process.versions.node !== pin.tools.node ||
    execFileSync('npm', ['--version'], { env: environment(), encoding: 'utf8' }).trim() !== pin.tools.npm
  )
    throw Error('Use Node ' + pin.tools.node + ' with npm ' + pin.tools.npm + ' for the shared UI')
  for (const name of ['node_modules', 'dist']) {
    const previous = fs.lstatSync(path.join(dir, name), { throwIfNoEntry: false })
    if (previous && !previous.isDirectory()) throw Error('Unexpected UI build directory')
  }
  execFileSync('npm', ['run', 'build', '--ignore-scripts'], { cwd: dir, stdio: 'inherit', env: environment() })
  verifyBuild(dir)
}

module.exports = { pin, sha, inventory, verifySource, verifyBuild, fetchSource, build, unpack }
if (require.main === module) {
  const directory = path.resolve('out/ui-source')
  if (process.argv[2] === 'fetch') fetchSource(directory)
  else if (process.argv[2] === 'build') build(directory)
  else throw Error('Expected fetch or build')
  console.log(pin.name, pin.version, pin.revision, process.argv[2], 'verified')
}
