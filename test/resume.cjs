// Use an isolated Codex profile and a loopback-only model. No account or external worker.
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { local } = require('../local.cjs')
const { home } = require('../home.cjs')
const assert = require('node:assert/strict')
const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'mew-rpc-'))
const seen = []
const exits = []
const legacy = process.argv.includes('--legacy')
const missing = process.argv.includes('--missing')
let revision, snapshot, updates = 0
const server = require('node:http').createServer(async (req, res) => {
  let body = ''
  for await (const chunk of req) body += chunk
  if (!req.url.endsWith('/responses')) return res.writeHead(404).end()
  const { tools, input } = JSON.parse(body)
  seen.push({ tools: tools.map(t => t.name), input: JSON.stringify(input) })
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  function send(type, data) { res.write('data: ' + JSON.stringify({ type, ...data }) + '\n\n') }
  const item = seen.length === 2 ? { type: 'function_call', name: 'update_priorities',
    id: 'fc_example', call_id: 'call_example',
    arguments: JSON.stringify({ revision, changes: [{ action: 'add', title: 'Orchard' }] }) } :
    { type: 'message', id: 'msg_' + seen.length, role: 'assistant',
      content: [{ type: 'output_text', text: 'Recorded answer ' + seen.length }] }
  send('response.output_item.added', { item })
  send('response.output_item.done', { item })
  send('response.completed', { response: { id: 'resp_' + seen.length, status: 'completed', output: [item] } })
  res.end()
})
server.listen(0, '127.0.0.1', async () => {
  let supervisor
  try {
    for (let i = 0; i < 3; i++) {
      supervisor = home(root, {}, structuredClone(snapshot), data => {
        if (JSON.stringify(data.days) !== JSON.stringify(snapshot?.days)) updates++
        snapshot = structuredClone(data)
      }, (dir, dialog, _, context) => local(dir, dialog, (cmd, args, opts) => {
        const proc = spawn(cmd, [
          '-c', 'model_provider="fixture"', '-c', 'features.apps=false',
          '-c', 'model_providers.fixture={name="fixture",wire_api="responses",base_url="http://127.0.0.1:' + server.address().port + '/v1"}',
          '-c', 'cli_auth_credentials_store="file"', 'app-server'
        ], { ...opts, env: { ...opts.env, HOME: root } })
        exits.push(require('node:events').once(proc, 'close'))
        return proc
      }, legacy && !i ? { ...context, tools: context.tools.filter(t => !t.name.includes('priorities')) } : context))
      revision = (await supervisor.invoke('homeState')).today.revision
      const prompt = ['Remember apricots', 'Add Orchard once', 'Check Today'][i]
      let state = await supervisor.invoke('homeStart', { id: 'home', model: 'gpt-5', prompt })
      for (let n = 0; n < 200 && state.runs.at(-1).active; n++) {
        await new Promise(resolve => setTimeout(resolve, 50))
        state = await supervisor.invoke('homeState')
      }
      const run = state.runs.at(-1)
      console.log(i, run.status, seen.length, state.today.items.length)
      assert.equal(run.status, 'completed')
      if (i) assert.deepEqual(state.today.items.map(item => item.title), ['Orchard'])
      supervisor.stop()
      await exits.at(-1)
      if (!i && missing) Object.values(snapshot.sessions)[0].id = crypto.randomUUID()
      if (!i && legacy) {
        const key = Object.keys(snapshot.sessions)[0]
        snapshot.sessions[key] = snapshot.sessions[key].id
      }
    }
    assert.equal(seen.length, 4)
    assert.equal(updates, 1)
    assert.equal(seen[0].tools.includes('update_priorities'), !legacy)
    for (const request of seen.slice(1)) {
      for (const tool of ['read_priorities', 'update_priorities']) assert.ok(request.tools.includes(tool))
      assert.match(request.input, /Remember apricots/)
      assert.match(request.input, /Recorded answer 1/)
      assert.equal(request.input.split('Add Orchard once').length, 2)
    }
    console.log('Passed continuity and single priority save')
  } finally {
    supervisor?.stop()
    await Promise.all(exits)
    server.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
