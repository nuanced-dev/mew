const test: typeof import('node:test') = require('node:test')
const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const fs: typeof import('node:fs') = require('node:fs')
const os: typeof import('node:os') = require('node:os')
const path: typeof import('node:path') = require('node:path')
const { EventEmitter, once }: typeof import('node:events') = require('node:events')
const { PassThrough }: typeof import('node:stream') = require('node:stream')
const { local } = require('../local.cjs')
const { writing } = require('../writing.cjs')

interface Sent {
  method:string
  params:{approvalPolicy:string,sandbox:string,expectedTurnId:string,dynamicTools:{name:string}[],threadId:string}
  result:{decision:string,answers:Record<string,{answers:string[]}>,success:boolean,contentItems:{text:string}[]}
}
function fixture(t: import('node:test').TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-'))
  t.after(() => fs.rmSync(root, { recursive: true }))
  return root
}
test('Markdown saves only the selected file and detects stale drafts', async t => {
  const file = path.join(fixture(t), 'test.md')
  fs.writeFileSync(file, 'Hello World')
  const edit = writing({ showOpenDialog: async () => ({ filePaths: [file] }) })
  const { id, original } = await edit('openMarkdown')
  await edit('saveMarkdown', { id, original, content: 'Hi' })
  assert.equal(fs.readFileSync(file, 'utf8'), 'Hi')
  fs.writeFileSync(file, 'Other draft')
  await assert.rejects(edit('saveMarkdown', { id, original: 'Hi', content: 'Again' }))
  assert.equal(fs.readFileSync(file, 'utf8'), 'Other draft')
})

test('Codex transport routes explicit one-time approval, steer and interrupt', async t => {
  const root = fixture(t)
  const proc = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill() {} })
  const messages: Sent[] = []
  const reply = (obj:unknown) => proc.stdout.write(JSON.stringify(obj) + '\n')
  proc.stdin.on('data', data => {
    const message = JSON.parse(data)
    messages.push(message)
    if (message.method && message.id) reply({ id: message.id, result: { thread: { id: 'a' }, turn: { id: 'b' } } })
  })
  const permission = Promise.withResolvers()
  const agent = local(root, {
    showOpenDialog: async () => ({ filePaths: [root] }),
    showMessageBox: async (options:{defaultId:number, detail:string}) => {
      assert.equal(options.defaultId, 0)
      assert.match(options.detail, /example/)
      return permission.promise
    }
  }, () => proc)
  await agent.invoke('localFolder')
  await agent.invoke('localStart', { prompt: 'Hello', writable: true })
  const thread = messages.find(m => m.method === 'thread/start')!
  assert.equal(thread.params.approvalPolicy, 'on-request')
  assert.equal(thread.params.sandbox, 'workspace-write')
  const answer = once(proc.stdin, 'data')
  reply({ id: 99, method: 'item/commandExecution/requestApproval', params: { command: 'echo example' } })
  assert.equal((await agent.invoke('localState')).status, 'Approval')
  permission.resolve({ response: 1 })
  await answer
  assert.equal(messages.at(-1)!.result.decision, 'accept')
  reply({ id: 100, method: 'item/tool/requestUserInput', params: { questions:[{ id:'fruit', question:'Which fruit?' }] } })
  const state = await agent.invoke('localState')
  assert.equal(state.status, 'Question')
  await assert.rejects(agent.invoke('localAnswer', { token:'old', responses:['apple'] }))
  await agent.invoke('localAnswer', { token:state.question.token, responses:['pear'] })
  assert.deepEqual(messages.at(-1)!.result.answers.fruit.answers, ['pear'])
  await agent.invoke('localSteer', { prompt: 'Next' })
  assert.equal(messages.at(-1)!.params.expectedTurnId, 'b')
  await agent.invoke('localCancel')
  assert.equal(messages.at(-1)!.method, 'turn/interrupt')
  agent.stop()
})

test('Codex Home tools round trip and resume the saved thread across processes', async t => {
  const root = fixture(t)
  const messages: Sent[] = []
  const sessions = {}
  function open() {
    const proc = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill() {} })
    const reply = (data:unknown) => proc.stdout.write(JSON.stringify(data) + '\n')
    proc.stdin.on('data', data => {
      const message = JSON.parse(data)
      messages.push(message)
      if (message.method && message.id) reply({ id: message.id, result: { thread: { id: 'saved' }, turn: { id: 'turn' } } })
    })
    const client = local(root, {}, () => proc, { sessions, persist() {},
      tools: [{ name: 'list_projects', type: 'function' }],
      tool: async (name:string) => { assert.equal(name, 'list_projects'); return ['Orchard'] }
    })
    return { client, proc, reply }
  }
  const first = open()
  await first.client.invoke('localStart', { prompt: 'My projects' })
  assert.equal(messages.find(m => m.method === 'thread/start')!.params.dynamicTools[0].name, 'list_projects')
  const response = once(first.proc.stdin, 'data')
  first.reply({ id: 101, method: 'item/tool/call', params: { tool: 'list_projects', arguments: {} } })
  await response
  assert.equal(messages.at(-1)!.result.success, true)
  assert.match(messages.at(-1)!.result.contentItems[0].text, /Orchard/)
  first.client.stop()
  const second = open()
  await second.client.invoke('localStart', { prompt: 'Continue' })
  assert.equal(messages.find(m => m.method === 'thread/resume')!.params.threadId, 'saved')
  second.client.stop()
})

test('New Markdown refuses replacement and oversized saves, and respects sign-out', async t => {
  const filePath = path.join(fixture(t), 'Draft.md')
  let choose = () => ({ filePath })
  const edit = writing({ showSaveDialog: () => choose() })
  const { id, original } = await edit('newMarkdown')
  await edit('saveMarkdown', { id, original, content: 'Keep' })
  await assert.rejects(edit('newMarkdown'))
  await assert.rejects(edit('saveMarkdown', { id, original: 'Keep', content: 'é'.repeat(1000001) }))
  assert.equal(fs.readFileSync(filePath, 'utf8'), 'Keep')
  choose = () => ({ filePath: filePath + '.md' })
  const pending = edit('newMarkdown')
  await edit('clear')
  assert.equal(await pending, undefined)
  assert.equal(fs.existsSync(filePath + '.md'), false)
})

test('only a missing resume can fall back and an uncertain turn never retries', async t => {
  const root = fixture(t)
  for (const missing of [false, true]) {
    const calls: string[] = []
    const proc = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill() {} })
    proc.stdin.on('data', data => {
      const { id, method } = JSON.parse(data)
      calls.push(method)
      const error = method === 'thread/resume' || method === 'turn/start'
        ? { message: missing ? 'no rollout found for thread id old' : 'permission denied' } : undefined
      if (id) proc.stdout.write(JSON.stringify({ id, error, result: { thread: { id: 'new' } } }) + '\n')
    })
    const key = JSON.stringify([path.join(root, 'Home'), '', 'read-only', 'on-request'])
    const sessions = { [key]: 'old' }
    const agent = local(root, {}, () => proc, { sessions, persist() {} })
    const state = await agent.invoke('localStart', { prompt: 'Once' })
    assert.match(state.status, missing ? /unconfirmed/ : /Nothing sent/)
    for (const method of ['thread/start', 'turn/start'])
      assert.equal(calls.filter(m => m === method).length, Number(missing))
    assert.equal(sessions[key], missing ? 'new' : 'old')
    agent.stop()
  }
})

test('malformed provider errors settle the outstanding request without sending a turn', { timeout:3000 }, async t => {
  const proc = Object.assign(new EventEmitter(), { stdin:new PassThrough(), stdout:new PassThrough(), kill() {} })
  const sent:string[] = []
  proc.stdin.on('data', data => {
    const { id, method } = JSON.parse(data)
    sent.push(method)
    proc.stdout.write(JSON.stringify({id, error:{message:42}}) + '\n')
  })
  const agent = local(fixture(t), {}, () => proc)
  const result = await agent.invoke('localStart', { prompt:'Read' })
  assert.match(result.status, /Could not start/)
  assert.deepEqual(sent, ['initialize'])
  assert.equal((await agent.invoke('localState')).active, false)
})
