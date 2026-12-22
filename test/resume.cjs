// Exercise installed app-server with an empty home and a loopback-only model.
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
const server = require('node:http').createServer(async (req, res) => {
  let body = ''
  for await (const chunk of req) body += chunk
  if (!req.url.endsWith('/responses')) return res.writeHead(404).end()
  seen.push(JSON.parse(body).tools.map(t => t.name))
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  res.end('data: {"type":"response.completed","response":{"id":"resp_example","status":"completed","output":[]}}\n\n')
})
server.listen(0, '127.0.0.1', async () => {
  let agent, config
  try {
    const supervisor = home(root, {}, undefined, () => {}, (r,d,l,c) => {
      config = c
      return { invoke: async () => ({active:false}), stop() {} }
    })
    await supervisor.invoke('homeStart', {id:'home',prompt:'example'})
    for (let i = 0; i < 2; i++) {
      agent = local(root, {}, (cmd, args, opts) => {
        const proc = spawn(cmd, [
          '-c', 'model_provider="fixture"', '-c', 'features.apps=false',
          '-c', 'model_providers.fixture={name="fixture",wire_api="responses",base_url="http://127.0.0.1:' + server.address().port + '/v1"}',
          ...args
        ], { ...opts, env: { ...opts.env, HOME: root } })
        exits.push(require('node:events').once(proc, 'close'))
        return proc
      }, legacy && !i ? { ...config, tools: config.tools.filter(t => !t.name.includes('priorities')) } : config)
      let state = await agent.invoke('localStart', { model:'gpt-5', prompt:'hello' })
      for (let n = 0; n < 100 && state.active; n++) {
        await new Promise(resolve => setTimeout(resolve, 50))
        state = await agent.invoke('localState')
      }
      console.log(i ? 'resume' : 'start', state.status, seen.at(-1)?.filter(t => t?.includes('priorities')))
      assert.equal(state.status, 'completed')
      agent.stop()
      await exits.at(-1)
    }
    assert.equal(seen.length, 2)
    for (const tools of seen) for (const name of ['read_priorities','update_priorities']) assert.equal(tools.includes(name), !legacy)
  } finally {
    agent?.stop()
    await Promise.all(exits)
    server.close()
    fs.rmSync(root, {recursive:true,force:true})
  }
})
