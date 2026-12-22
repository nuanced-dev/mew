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
  if (['ui/usage.js', 'shared/sessions.js', 'shared/run-review.js'].includes(file)) return file.replace('.js', '.ts')
  return /^(main|home|automations|priorities|preferences|local|preload|release|schedule|cloud|worktrees)\.cjs$/.test(file) ? file.replace('.cjs', '.cts') : file
}
module.exports = { compile, output, source }
