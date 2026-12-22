const fs: typeof import('node:fs') = require('node:fs')
const path: typeof import('node:path') = require('node:path')
const compiler: { compile(file: string, source: Buffer): Buffer, output(file: string): string } = require('./compile.cts')
const destination = 'out/build'
fs.rmSync(destination, { recursive: true, force: true })
for (const dir of ['.', 'ui', 'shared', 'assets', 'test', 'test/fixtures']) {
  fs.mkdirSync(path.join(destination, dir), { recursive: true })
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || entry.name.endsWith('.d.ts')) continue
    const file = path.join(dir, entry.name)
    if (/\.(?:[cm]?jsx?|tsx)$/.test(file) || /^test\/(?:(?:shared-)?package|mac-release|fixtures\/continuity)\.cts$/.test(file)) continue
    if (dir === '.' && !/\.cts$|^package\.json$/.test(file)) continue
    fs.writeFileSync(path.join(destination, compiler.output(file)), compiler.compile(file, fs.readFileSync(file)), { flag: 'wx' })
  }
}
