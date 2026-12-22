// Keep classic browser scripts and sandboxed CommonJS free of module helpers.
const { stripTypeScriptTypes }: typeof import('node:module') = require('node:module')
function compile(file: string, source: Buffer) {
  if (!/\.c?ts$/.test(file)) return source
  return Buffer.from(stripTypeScriptTypes(source.toString(), { mode: 'strip' }))
}
function output(file: string) {
  return file.replace(/\.(c?)ts$/, '.$1js')
}
function source(file: string) {
  if (file.startsWith('shared/')) return file.replace(/\.cjs$/, '.cts').replace(/(sessions|run-review)\.js$/, '$1.ts')
  if (file === 'ui/usage.js') return file.replace('.js', '.ts')
  return file.replace(/\.cjs$/, '.cts')
}
module.exports = { compile, output, source }
export type Compile = { source: typeof source, output: typeof output, compile: typeof compile }
