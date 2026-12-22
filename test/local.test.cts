const test: typeof import('node:test') = require('node:test')
const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const fs: typeof import('node:fs') = require('node:fs')
const os: typeof import('node:os') = require('node:os')
const path: typeof import('node:path') = require('node:path')
const { EventEmitter, once }: typeof import('node:events') = require('node:events')
const { PassThrough }: typeof import('node:stream') = require('node:stream')
const { local, ToolError } = require('../local.cjs')
const { writing } = require('../writing.cjs')

interface Sent {
  method:string
  params:{approvalPolicy:string,sandbox:string,expectedTurnId:string,dynamicTools:{name:string}[],threadId:string}
  result:{decision:string,answers:Record<string,{answers:string[]}>,success:boolean,contentItems:{text:string}[]}
}
function fixture(t: import('node:test').TestContext) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mew-')))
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
      tool: async (name:string) => {
        if (name === 'dispatch_local') throw new ToolError('Choose a repository from list_projects')
        if (name !== 'list_projects') throw Error('private path')
        return ['Orchard']
      }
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
  for (const [tool, text] of [['dispatch_local', 'Choose a repository from list_projects'], ['unknown', 'Request declined or unavailable.']]) {
    const sent = once(first.proc.stdin, 'data')
    first.reply({ id: 102, method: 'item/tool/call', params: { tool, arguments: {} } })
    await sent
    assert.equal(messages.at(-1)!.result.success, false)
    assert.equal(messages.at(-1)!.result.contentItems[0].text, text)
  }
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

test('speed is explicit on start, resume and turns, and fails closed before submitting', async t => {
  const root = fixture(t)
  const sessions = {}
  const sent: {method:string, params:Record<string,unknown>}[] = []
  let dropped = false
  async function start(serviceTier:string) {
    const proc = Object.assign(new EventEmitter(), { stdin:new PassThrough(), stdout:new PassThrough(), kill() {} })
    proc.stdin.on('data', data => {
      const { id, method, params } = JSON.parse(data)
      if (!id) return
      sent.push({ method, params })
      const result = method === 'model/list' ? (params.cursor ? {
        data:[{model:'a', displayName:'A', serviceTiers:[{id:'priority'}], additionalSpeedTiers:['ultrafast']}]
      } : { data:[{model:'b', displayName:'B', defaultServiceTier:'fast'}], nextCursor:'more' }) :
        { model:'a', thread:{id:'one'}, turn:{id:'two'},
          serviceTier:dropped ? null : params.serviceTier === 'fast' ? 'priority' : params.serviceTier }
      proc.stdout.write(JSON.stringify({id, result}) + '\n')
    })
    const agent = local(root, {}, () => proc, { sessions, persist() {} })
    try {
      return await agent.invoke('localStart', { prompt:'Hello', model:serviceTier === 'unsupported' ? 'b' : 'a',
        effort:'high', serviceTier:serviceTier === 'unsupported' ? 'fast' : serviceTier })
    } finally { agent.stop() }
  }
  for (const speed of ['ultrafast','fast','flex']) {
    sent.length = 0
    assert.equal((await start(speed)).active, true)
    const tier = speed === 'flex' ? 'default' : speed
    const calls = sent.filter(r => /^(thread|turn)\//.test(r.method))
    assert.deepEqual(calls.map(r => [r.method,r.params.serviceTier]),
      [[speed === 'ultrafast' ? 'thread/start' : 'thread/resume', tier], ['turn/start',tier]])
    assert.deepEqual(calls[1].params, {threadId:'one', input:[{type:'text',text:'Hello'}], effort:'high', serviceTier:tier,
      model:'a',cwd:path.join(root,'Home'),approvalPolicy:'on-request',sandboxPolicy:{type:'readOnly',networkAccess:false}})
  }
  sent.length = 0
  assert.match((await start('unsupported')).status, /Nothing sent/)
  dropped = true
  assert.match((await start('fast')).status, /Nothing sent/)
  assert(!sent.some(r => r.method === 'turn/start'))
})

test('inline approvals stay with the active turn and completed items retain start order', async t => {
  const root = fixture(t)
  const proc = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill() {} })
  const messages: Sent[] = []
  const reply = (data:unknown) => proc.stdout.write(JSON.stringify(data) + '\n')
  proc.stdin.on('data', data => {
    const message = JSON.parse(data)
    messages.push(message)
    if (message.method && message.id) reply({ id: message.id, result: { thread: { id: 'a' }, turn: { id: 'b' } } })
  })
  const agent = local(root, {}, () => proc, { inline:true, folder:root })
  t.after(agent.stop)
  await agent.invoke('localStart', { prompt:'Check files' })
  const item = { id:'one', type:'commandExecution', command:'ls' }
  reply({ method:'item/started', params:{ item } })
  reply({ id:99, method:'item/commandExecution/requestApproval', params:{ threadId:'a', turnId:'b', command:'ls' } })
  const { pending } = await agent.invoke('localState')
  await assert.rejects(agent.invoke('localDecision', { token:'old', decision:'accept' }))
  await agent.invoke('localDecision', { token:pending.token, decision:'decline' })
  assert.equal(messages.at(-1)!.result.decision, 'decline')
  await assert.rejects(agent.invoke('localDecision', { token:pending.token, decision:'accept' }))
  reply({ method:'item/completed', params:{ item:{ id:'two', type:'agentMessage', text:'Stopped' } } })
  reply({ method:'item/completed', params:{ item:{ ...item, status:'declined' } } })
  reply({ method:'turn/completed', params:{ turn:{ id:'b', status:'completed' } } })
  const state = await agent.invoke('localState')
  assert.deepEqual(state.messages.map((e:import('../thread-types').ChatMessage) => e.kind === 'activity' ? [e.activityItemId,e.activityState] : [e.agentMessageItemId,e.content]),
    [['one','failed'],['two','Stopped']])
})

test('local inputs resolve skills against the destination and send attachment content without file access', async t => {
  const root = fixture(t)
  const proc = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill() {} })
  const skill = { name:'notes', path:path.join(root,'SKILL.md') }
  const turns: {type:string,text?:string}[][] = []
  proc.stdin.on('data', data => {
    const {id,method,params} = JSON.parse(data)
    if (!id) return
    if (method === 'turn/start' || method === 'turn/steer') turns.push(params.input)
    const result = method === 'skills/list'
      ? {data:[{cwd:root, skills:[{...skill, description:'Read notes', enabled:true}]}]}
      : {thread:{id:'a'},turn:{id:'b'}}
    proc.stdout.write(JSON.stringify({id,result}) + '\n')
  })
  const agent = local(root, {}, () => proc, {folder:root})
  t.after(agent.stop)
  const files = [{name:'notes.txt', mediaType:'text/plain', data:new TextEncoder().encode('Three trees')}]
  await agent.invoke('localStart', {prompt:'Read', files, skills:[skill,skill]})
  assert.deepEqual(turns[0].map(i => i.type), ['text','skill','text'])
  assert.match(turns[0][2].text!, /Three trees/)
  await assert.rejects(agent.invoke('localSteer',{prompt:'Read',skills:[{...skill,path:'/other'}]}))
  await assert.rejects(agent.invoke('localSteer',{prompt:'Read',images:[{dataUrl:'file:///other'}]}))
  assert.equal(turns.length,1)
})

test('Desktop stream persists ordered steps across Home restart and never restores queued authority', async t => {
  const root = fixture(t)
  const folder = path.join(root,'Orchard')
  fs.mkdirSync(folder)
  const {home} = require('../home.cjs')
  const proc = Object.assign(new EventEmitter(), {stdin:new PassThrough(),stdout:new PassThrough(),kill(){}})
  const reply = (data:unknown) => proc.stdout.write(JSON.stringify(data)+'\n')
  const results:unknown[] = []
  proc.stdin.on('data', data => {
    const {method,id,result} = JSON.parse(data)
    if (result) results.push(result)
    if (method && id) reply({id,result:{thread:{id:'thread'},turn:{id:'turn'}}})
  })
  const file = path.join(root,'state.json')
  const save = (data:unknown) => fs.writeFileSync(file,JSON.stringify(data))
  save({projects:[{id:'p',name:'Orchard',path:folder}],selected:'p',runs:[],sessions:{}})
  const open = ():ReturnType<import('../home.cts').HomeFactory> => home(root,{},JSON.parse(fs.readFileSync(file,'utf8')),save,
    (_:string, __:unknown, ___:undefined, context:unknown) => local(root,{},()=>proc,context),Date.now,true)
  const app = open()
  t.after(app.stop)
  const {runs:[{id}]} = await app.invoke('homeStart',{id:'p',current:'p',prompt:'Inspect and edit'},true)
  const event = (method:string, params:object, rpc?:number) =>
    reply({method,id:rpc,params:{threadId:'thread',turnId:'turn',...params}})
  event('item/agentMessage/delta',{itemId:'intro',delta:'Checking'})
  event('item/completed',{item:{id:'intro',type:'agentMessage',phase:'commentary',text:'Checking files'}})
  const command = {type:'commandExecution',id:'cmd',command:'ls'}
  event('item/started',{item:command})
  event('item/commandExecution/requestApproval',command,44)
  event('item/tool/requestUserInput',{questions:[{id:'fruit',question:'Which fruit?'}]},45)
  const first = (await app.invoke('homeState')).decisions[id]
  await app.invoke('homeSelect',{id:'home'})
  await assert.rejects(app.invoke('homeDecision',{id,token:first.token,decision:'accept'},true))
  assert.equal(results.length,0)
  await app.invoke('homeSelect',{id:'p'})
  const second = await app.invoke('homeDecision',{id,token:first.token,decision:'accept'},true)
  assert.deepEqual(results,[{decision:'accept'}])
  event('item/completed',{item:{...command,aggregatedOutput:'Orchard.txt'}})
  await app.invoke('homeAnswer',{id,token:second.questions[id]!.token,responses:['Pear']},true)
  event('item/started',{item:{type:'fileChange',id:'edit',changes:[{path:'Orchard.txt'}]}})
  event('item/fileChange/requestApproval',{itemId:'edit'},46)
  const edit = (await app.invoke('homeState')).decisions[id]
  assert(edit.token && edit.token !== first.token)
  assert(!fs.readFileSync(file,'utf8').includes(edit.token))
  app.stop()
  const reopened = open()
  t.after(reopened.stop)
  const restored = await reopened.invoke('homeState')
  assert.deepEqual(restored.decisions,{})
  assert.equal(restored.runs[0].status,'Interrupted on exit')
  assert.equal(restored.runs[0].messages?.find(m => m.kind === 'activity')?.activityLabel,'Command completed')
  assert.deepEqual(restored.runs[0].messages?.map(m => m.kind === 'activity'
    ? [m.activityItemId,m.activityState,m.activityToolOutput] : m.content),
    ['Checking files',['cmd','completed','Orchard.txt'],'Input decisions:\n- Which fruit?: Pear',['edit','canceled',undefined]])
  await assert.rejects(reopened.invoke('homeDecision',{id,token:edit.token,decision:'accept'},true))
})

test('turn binding replays early items once and fences late requests after interrupt', async t => {
  const root = fixture(t)
  const proc = Object.assign(new EventEmitter(), {stdin:new PassThrough(),stdout:new PassThrough(),kill(){}})
  const reply = (message:unknown) => proc.stdout.write(JSON.stringify(message)+'\n')
  const params = {threadId:'t',turnId:'live',command:'ls'}
  const approval = (id:number) => reply({id,method:'item/commandExecution/requestApproval',params})
  const responses:number[] = []
  proc.stdin.on('data',data=>{
    const {id,method} = JSON.parse(data)
    if (!method) { responses.push(id); return }
    if (!id) return
    if (method === 'turn/start') {
      reply({method:'item/completed',params:{threadId:'t',item:{id:'old',turnId:'previous',type:'agentMessage',text:'wrong'}}})
      reply({method:'item/agentMessage/delta',params:{...params,itemId:'note',delta:'Checking'}})
      approval(77)
    }
    reply({id,result:{thread:{id:'t'},turn:{id:'live'}}})
  })
  const agent = local(root,{},()=>proc,{inline:true,folder:root})
  t.after(agent.stop)
  const started = await agent.invoke('localStart',{prompt:'Check'})
  assert.equal(started.messages.length,1)
  assert.equal(started.output,'Checking')
  assert(started.pending.token)
  await agent.invoke('localCancel')
  approval(78)
  assert.deepEqual(responses,[77,78])
  await assert.rejects(agent.invoke('localDecision',{token:started.pending.token,decision:'accept'}))
  await assert.rejects(agent.invoke('localSteer',{prompt:'Too late'}))
  reply({method:'turn/completed',params:{threadId:'t',turn:{id:'live',status:'interrupted'}}})
  assert.equal((await agent.invoke('localState')).status,'interrupted')
})
