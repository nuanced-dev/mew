const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { EventEmitter, once } = require('node:events')
const { PassThrough } = require('node:stream')
const { local } = require('../local.cjs')
const { writing } = require('../writing.cjs')

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-'))
  t.after(() => fs.rmSync(root, { recursive: true }))
  return root
}
test('Markdown saves only the selected file and detects stale drafts', async t => {
  const file = path.join(fixture(t), 'test.md')
  fs.writeFileSync(file, 'Hello World')
  const edit = writing({ showOpenDialog: async () => ({ filePaths: [file] }) })
  const { original } = await edit('openMarkdown')
  await edit('saveMarkdown', { original, content: 'Hi' })
  assert.equal(fs.readFileSync(file, 'utf8'), 'Hi')
  fs.writeFileSync(file, 'Other draft')
  await assert.rejects(edit('saveMarkdown', { original: 'Hi', content: 'Again' }))
  assert.equal(fs.readFileSync(file, 'utf8'), 'Other draft')
})

test('Codex transport routes explicit one-time approval, steer and interrupt', async t => {
  const root = fixture(t)
  const proc = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill() {} })
  const messages = []
  const reply = obj => proc.stdout.write(JSON.stringify(obj) + '\n')
  proc.stdin.on('data', data => {
    const message = JSON.parse(data)
    messages.push(message)
    if (message.method && message.id) reply({ id: message.id, result: { thread: { id: 'a' }, turn: { id: 'b' } } })
  })
  const agent = local(root, {
    showOpenDialog: async () => ({ filePaths: [root] }),
    showMessageBox: async options => {
      assert.equal(options.defaultId, 0)
      assert.match(options.detail, /example/)
      return { response: 1 }
    }
  }, () => proc)
  await agent.invoke('localFolder')
  await agent.invoke('localStart', { prompt: 'Hello', writable: true })
  const thread = messages.find(m => m.method === 'thread/start')
  assert.equal(thread.params.approvalPolicy, 'on-request')
  assert.equal(thread.params.sandbox, 'workspace-write')
  const answer = once(proc.stdin, 'data')
  reply({ id: 99, method: 'item/commandExecution/requestApproval', params: { command: 'echo example' } })
  await answer
  assert.equal(messages.at(-1).result.decision, 'accept')
  await agent.invoke('localSteer', { prompt: 'Next' })
  assert.equal(messages.at(-1).params.expectedTurnId, 'b')
  await agent.invoke('localCancel')
  assert.equal(messages.at(-1).method, 'turn/interrupt')
  agent.stop()
})
