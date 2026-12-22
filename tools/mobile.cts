// Xcode invokes this without npm dependencies. Use the same compiler as the Mac inventory.
const fs: typeof import('node:fs') = require('node:fs')
const path: typeof import('node:path') = require('node:path')
const { compile }: {compile(file: string, bytes: Buffer): Buffer} = require('./compile.cts')
const output = process.argv[2]
if (!output) throw Error('Expected a resources directory')
fs.mkdirSync(output, { recursive: true })
for (const name of ['sessions', 'run-review']) {
  const file = path.resolve(__dirname, '../shared', name + '.ts')
  fs.writeFileSync(path.join(output, name + '.js'), compile(file, fs.readFileSync(file)))
}
