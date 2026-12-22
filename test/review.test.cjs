const test = require('node:test')
const assert = require('node:assert/strict')
const { reviewRuns, streamFlags } = require('../shared/run-review.js')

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
  delete data.stdout
  assert.deepEqual(streamFlags(data, 'stdout'), ['unavailable'])
  assert.deepEqual(streamFlags({stderr:'ok'}, 'stderr'), ['completeness unknown'])
})
