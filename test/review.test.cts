const test: typeof import('node:test') = require('node:test')
const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const { reviewRuns, streamFlags, checkoutLabel } = require('../shared/run-review.js')

function sample() {
  const scope = { projectId:'project', sessionId:'session' }
  const point = { kind:'checkpoint', runId:'run', checkpointId:'point', pin:'demo/code@' + 'a'.repeat(40) }
  const project = { projectId:'project', history:[{ record:point }] }
  const state = { projectId:'project', run:'run', checkpointId:'point',
    artifacts:[{ session:'session', seq:15, type:'output' }] }
  const events = [
    { kind:'worker', run:'run', seq:12, data:{ type:'command', seq:2, text:'git diff -- file' } },
    { kind:'worker', run:'other', seq:13, data:{ type:'command', seq:2, text:'private' } },
    { kind:'worker', run:'run', seq:15, data:{ type:'output', seq:3, exitCode:0, stdout:'diff  \n' } }
  ]
  return { scope, project, state, events, read:() => reviewRuns(scope, project, [state], events) }
}

test('takeover requires a readable project checkpoint matching the run and current session', () => {
  const { read, state, project, scope } = sample()
  assert.equal(read()[0].outputs[0].data.stdout, 'diff  \n')
  scope.sessionId = 'other'
  assert.deepEqual(read()[0].outputs, [])
  scope.sessionId = 'session'
  state.run = 'other'
  assert.deepEqual(read(), [])
  state.run = 'run'
  state.projectId = 'other'
  assert.deepEqual(read(), [])
  state.projectId = 'project'
  project.history = []
  assert.deepEqual(read(), [])
})

test('missing or mismatched history never supplies a command or invents output', () => {
  const { events, read } = sample()
  const receipt = () => read()[0].outputs[0]
  assert.equal(receipt().kind, 'Git diff')
  events[0].data.text = 'build/rattle check example'
  assert.equal(receipt().kind, 'Proof output')
  events[0].data.seq = 1
  assert.equal(receipt().command, null)
  events[2].run = 'other'
  assert.equal(receipt().data, undefined)
  events[2].run = 'run'
  events[2].kind = 'chat'
  assert.equal(receipt().data, undefined)
})

test('preserve exact clipped streams, distinguish empty, unavailable and unknown completeness', () => {
  const data = { exitCode:0, stdout:'', stdoutRedacted:false, stdoutTruncated:false,
    stderr:'x'.repeat(15998) + ' \n', stderrTruncated:true, stderrRedacted:true }
  assert.deepEqual(streamFlags(data, 'stdout'), ['empty'])
  assert.deepEqual(streamFlags(data, 'stderr'), ['truncated', 'redacted'])
  assert.equal(data.stderr.length, 16000)
  Reflect.deleteProperty(data,'stdout')
  assert.deepEqual(streamFlags(data, 'stdout'), ['unavailable'])
  assert.deepEqual(streamFlags({stderr:'ok'}, 'stderr'), ['completeness unknown'])
})

const { checkSnapshot } = require('../shared/run-review.js')
const { createHash }: typeof import('node:crypto') = require('node:crypto')
function example(text = 'Δ\r\n🧪\n') {
  const { project, state, read } = sample()
  Object.assign(state,{revision:'a'.repeat(40)})
  Object.assign(project.history[0].record,{proofPath:'review/doc.md'})
  const proof = { path:'review/doc.md', text, step:3, bytes:Buffer.byteLength(text),
    sha256:createHash('sha256').update(text).digest('hex') }
  Object.assign(state,{proof})
  return read()[0] as {state:{proof:typeof proof,revision:string,unresolved?:{step:number}},
    point:{proofPath?:string},outputs:{seq:number,data?:{exitCode:number}}[]}
}

test('snapshot integrity binds exact UTF-8 bytes to the designated pin and latest output, including failed commands', async () => {
  const run = example()
  run.outputs[0].data!.exitCode = 7
  assert.equal(await checkSnapshot(run), null)
  assert.equal(await checkSnapshot(example('Δ'.repeat(8192))), null)
  for (const change of [
    r => { Object.assign(r.state,{proof:null}) },
    r => { delete r.point.proofPath },
    r => { r.state.proof.path = 'different.md' },
    r => { r.state.proof.bytes++ },
    r => { r.state.proof.sha256 = '0'.repeat(64) },
    r => { r.state.proof.text = r.state.proof.text.replace('Δ','β') },
    r => { r.state.proof.step++ },
    r => { r.state.unresolved = { step:4 } },
    r => { r.state.revision = 'b'.repeat(40) },
    r => { r.outputs.push({ seq:16 }) }
  ] satisfies ((r:typeof run)=>void)[]) {
    const other = example()
    change(other)
    assert.ok(await checkSnapshot(other))
  }
  for (const text of ['', 'a\0b', '\ud800', 'Δ'.repeat(8193), 'a'.repeat(16385)])
    assert.ok(await checkSnapshot(example(text)))
})

test('only explicit false flags permit a complete stream', () => {
  for (const flag of [null, undefined, 0, 'false', true])
    assert.ok(streamFlags({stdout:'body',stdoutRedacted:false,stdoutTruncated:flag}, 'stdout').length)
})

test('checkout labels preserve full revisions and distinguish unavailable worker state', () => {
  for (const value of [null, undefined, '', 'unknown', '1234', 'x'.repeat(40)])
    assert.equal(checkoutLabel(value), 'Checkout revision unavailable')
  for (const hash of ['a'.repeat(40), '0B'.repeat(32)])
    assert.equal(checkoutLabel(hash), 'Checkout · ' + hash)
})

test('mobile snapshot hashing stays local and fails closed when the bridge cannot verify bytes', async () => {
  const context = { module:{} as {exports:{checkSnapshot(run:ReturnType<typeof example>):Promise<string|null>}},
    TextEncoder, webkit:undefined as {messageHandlers:object}|undefined }
  require('node:vm').runInNewContext(require('node:fs').readFileSync(require.resolve('../shared/run-review.js'),'utf8'), context)
  const check = context.module.exports.checkSnapshot
  const run = example()
  assert.equal(await check(run), 'Digest check unavailable')
  const sessions = { postMessage:({ snapshotText }:{snapshotText:string}):unknown => createHash('sha256').update(snapshotText).digest('hex') }
  context.webkit = { messageHandlers:{ sessions } }
  assert.equal(await check(run), null)
  run.state.proof.sha256 = '0'.repeat(64)
  assert.equal(await check(run), 'Digest mismatch')
  sessions.postMessage = () => ({ status:401 })
  assert.equal(await check(run), 'Digest check unavailable')
})
