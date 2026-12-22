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
  if (file === 'ui/usage.js') return 'ui/usage.ts'
  return /^(main|preload|release|schedule|cloud|worktrees)\.cjs$/.test(file) ? file.replace('.cjs', '.cts') : file
}
module.exports = { compile, output, source }
