const test: typeof import('node:test') = require('node:test')
const assert: typeof import('node:assert/strict') = require('node:assert/strict')
type Account = import('../cloud.cts').Account
const { cloud }: {cloud: import('../cloud.cts').Cloud} = require('../cloud.cjs')
const project = 'https://github.com/octocat/Hello-World'
function fixture() {
  let saved: Account | null = null
  const calls: (RequestInit & {url: string})[] = []
  const queue: unknown[] = []
  function load() {
    return cloud({ read: () => saved, write: value => { saved = value } },
      url => assert.equal(url, 'https://app.nuanced.dev/verify'), async (url, options) => {
        calls.push({ url, ...options })
        const next = queue.shift()
        if (!next) throw Error()
        return Response.json(next)
      })
  }
  return { load, calls, queue }
}
test('pair only with Nuanced and never serialize credentials to the UI', async () => {
  const { load, queue, calls } = fixture()
  const api = load()
  queue.push({ verificationUrl: 'https://app.nuanced.dev.example.org', code: 'abc', pollToken: 'test' })
  await assert.rejects(api('pair'))
  await assert.rejects(api('list'))
  queue.push({ verificationUrl: 'https://app.nuanced.dev/verify', code: 'abc', pollToken: 'test' },
    { status: 'pending' }, { status: 'ready', token: 'fixture' }, { runs: [] })
  assert.deepEqual(await api('pair'), { code: 'abc' })
  assert.deepEqual(await api('poll'), {connected:false, history:[], pending:undefined})
  assert.deepEqual(await api('poll'), { connected: true, history: [], pending: undefined })
  await load()('list')
  assert.equal(new Headers(calls.at(-1)?.headers).get('Authorization'), 'Bearer fixture')
  assert.equal(calls.at(-1)!.redirect, 'error')
  await api('logout')
  await assert.rejects(load()('list'))
})
test('ambiguous POST survives restart with same ID, then read and cancel', async () => {
  const { load, calls, queue } = fixture()
  let api = load()
  queue.push({ verificationUrl: 'https://app.nuanced.dev/verify', code: 'abc', pollToken: 'test' },
    { status: 'ready', token: 'fixture' })
  await api('pair')
  await api('poll')
  const args = { project, prompt: 'Count the files' }
  await assert.rejects(api('start', args))
  api = load()
  await assert.rejects(api('start', { ...args, prompt: 'different' }))
  queue.push({ id: 'one' }, { status: 'running' }, {})
  const run = await api('start', args)
  assert.equal(calls.at(-2)!.body, calls.at(-1)!.body)
  assert.ok(JSON.parse(String(calls.at(-1)!.body)).requestId)
  assert.deepEqual(await api('get', run), {status:'running'})
  await api('cancel', run)
  assert.equal(calls.at(-1)!.url, 'https://app.nuanced.dev/api/mew/v1/runs/one/cancel')
  await assert.rejects(api('get', { id: '..' }))
  await api('logout')
  assert.deepEqual((await load()('state')).history, [])
})

test('malformed credentials and run payloads never become trusted renderer state', async () => {
  const { load, queue } = fixture()
  const api = load()
  queue.push({ verificationUrl:'https://app.nuanced.dev/verify', code:'abc', pollToken:'test' },
    { status:'ready', token:42 }, { status:'ready', token:'fixture' },
    { runs:[{ id:'..' }] }, { status:'running', events:[{seq:1,text:{}}] })
  await api('pair')
  await assert.rejects(api('poll'))
  assert.equal((await load()('state')).connected, false)
  await api('poll')
  await assert.rejects(api('list'))
  await assert.rejects(api('get', { id:'one' }))
})
