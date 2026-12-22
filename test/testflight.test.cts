const { test }: typeof import('node:test') = require('node:test')
const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const { spawnSync }: typeof import('node:child_process') = require('node:child_process')

function preview(...args: string[]) {
  return spawnSync('/bin/bash', ['ios/scripts/testflight.sh', '--dry-run', '--build', '42', ...args], {
    encoding: 'utf8',
    env: { PATH: '/usr/bin:/bin' }
  })
}

test('TestFlight preview keeps upload and provisioning opt-in', { skip: process.platform === 'win32' }, () => {
  const local = preview()
  assert.equal(local.status, 0)
  assert.match(local.stdout, /build 42/)
  assert.doesNotMatch(local.stdout, /Upload to|changes enabled/)
  const send = preview('--upload')
  assert.equal(send.status, 0)
  assert.match(send.stdout, /Upload to/)
  assert.doesNotMatch(send.stdout, /changes enabled/)
  const provision = preview('--allow-provisioning-updates')
  assert.equal(provision.status, 0)
  assert.match(provision.stdout, /changes enabled/)
  assert.doesNotMatch(provision.stdout, /Upload to/)
  assert.equal(preview('--unsigned').status, 0)
  for (const flag of ['--upload', '--allow-provisioning-updates', '--unknown', '--build']) {
    assert.equal(preview('--unsigned', flag).status, 2)
  }
})
