// Run only on the disposable second assembly, after verifying its original bytes.
// The driver sits outside the unchanged production payload and never ships.
const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const fs: typeof import('node:fs') = require('node:fs')
const { join, basename, dirname }: typeof import('node:path') = require('node:path')
const { spawnSync }: typeof import('node:child_process') = require('node:child_process')
const { compile }: import('../tools/compile.cts').Compile = require('../tools/compile.cts')

function signOut(temp: string) {
  assert.equal(fs.realpathSync(temp), temp)
  assert.equal(basename(dirname(temp)), 'out')
  assert.match(basename(temp), /^\.verify-[\w-]+$/)
  const app = join(temp, 'assembly/Mew.app/Contents')
  const shell = join(app, 'Resources/app')
  assert.equal(fs.realpathSync(shell), shell)
  fs.renameSync(shell, join(app, 'Resources/payload'))
  fs.mkdirSync(shell)
  const fixture = join(__dirname, 'fixtures/signout.cts')
  fs.writeFileSync(join(shell, 'driver.cjs'), compile(fixture, fs.readFileSync(fixture)))
  fs.writeFileSync(join(shell, 'package.json'), JSON.stringify({ name: 'offline-test', main: 'driver.cjs' }))
  for (const scenario of ['clean', 'confirm', 'interrupted']) {
    const home = fs.mkdtempSync(join(temp, 'isolated-'))
    for (const stage of [scenario, 'restart']) {
      const receipt = join(home, 'check-' + stage)
      fs.writeFileSync(receipt, 'start', { flag: 'wx' })
      const run = spawnSync(join(app, 'MacOS/Mew'), [
        '--verify-shared', '--noerrdialogs', '--disable-gpu', '--disable-background-networking',
        '--use-mock-keychain', '--user-data-dir=' + join(home, 'initial')
      ], {
        cwd: home, timeout: 40000, killSignal: 'SIGKILL',
        env: { PATH: '/usr/bin:/bin', HOME: home, CFFIXED_USER_HOME: home, TMPDIR: home + '/', STAGE: stage }
      })
      // Report only the last test step. Never print process output or profile contents.
      const step = fs.readFileSync(receipt, 'utf8')
      assert(run.status === 0 && step === 'passed', 'Sign-out failed at ' + scenario + '/' + stage + '/' + step)
    }
  }
  return true
}
module.exports = { signOut }
export type SignOut = { signOut: typeof signOut }
