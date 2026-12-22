// Prevent a green typecheck from silently omitting a new entry point.
const ts:typeof import('typescript') = require('typescript')
const fs:typeof import('node:fs') = require('node:fs')
const path:typeof import('node:path') = require('node:path')
const { execFileSync }:typeof import('node:child_process') = require('node:child_process')

const checked = new Set<string>()
for (const file of ['tsconfig.json', 'tsconfig.browser.json', 'tsconfig.ui.json']) {
  const config = ts.readConfigFile(file, ts.sys.readFile)
  if (config.error) throw Error('Cannot read ' + file)
  const project = ts.parseJsonConfigFileContent(config.config, ts.sys, process.cwd())
  if (project.errors.length || !project.options.strict || project.options.allowJs)
    throw Error('Expected a strict TypeScript project in ' + file)
  for (const name of project.fileNames) checked.add(path.relative(process.cwd(), name))
}

const commands = new Set(['tools/ui.cjs', 'tools/standalone.cjs', 'tools/shared.cjs', 'test/package.cjs', 'test/shared-package.cjs'])
const files = execFileSync('git', ['ls-files', '-z'], { encoding:'utf8' }).split('\0')
const tracked = new Set(files)
for (const file of commands) {
  const target = file.replace(/\.cjs$/, '.cts')
  if (!tracked.has(file) || !tracked.has(target) || !checked.has(target) ||
      fs.readlinkSync(file) !== path.basename(target) || !fs.lstatSync(target).isFile())
    throw Error('Unexpected command target ' + file)
}
for (const file of files) {
  if (!/\.[cm]?[jt]sx?$/.test(file) || commands.has(file)) continue
  if (!checked.has(file) || !fs.lstatSync(file).isFile()) throw Error('Outside strict TypeScript projects: ' + file)
}
