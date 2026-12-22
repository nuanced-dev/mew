// Exercise packaged adapters with disposable storage and a synthetic transport.
const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const fs: typeof import('node:fs') = require('node:fs')
const path: typeof import('node:path') = require('node:path')
const cryptoAPI: typeof import('node:crypto') = require('node:crypto')
const uuid = cryptoAPI.randomUUID
const repository = 'https://github.com/example/recovery'

type Session = { token: string, history: unknown[], pending?: { requestId: string } }
type ResponseBody = { error?: boolean, value?: unknown }
type TestHost = { call(action: string, args?: unknown): Promise<ResponseBody>, stop(): Promise<void> }
type Cloud = (store: {read(): Session, write(value: Session): void}, open: () => never,
              send: (url: string, init: {method: string, headers: Record<string,string>, body?: string,
                redirect: string}) => Promise<Response>) => (action: string, args?: unknown) => Promise<unknown>

async function recover(profile: string, app: string, generation: number) {
  const { startHost } = require('./document-host.cts') as {
    startHost(profile: string, key: Buffer, seed: unknown, app: string): Promise<TestHost>
  }
  const key = cryptoAPI.randomBytes(32)
  const pending = {requestId:uuid(), project:repository, prompt:'Previous request'}
  const history = [{id:uuid(), project:repository}]
  const drafts = [['home', 'Unsent Home', null, uuid()], ['cloud', 'Newer text', repository, uuid()]]
  const preferences = {size:'Large', model:'selected-model'}
  const seed = {token:uuid(), history, pending, composerDrafts:drafts, preferences}
  const shared = {key:uuid()+':'+uuid(), writer:uuid()}
  const item = {draft:'Private message', body:{requestId:uuid()}}
  const dir = path.join(profile, 'dev.nuanced.mew')
  const session = path.join(dir, 'session.bin')
  const floor = path.join(dir, 'renderer-generation')
  const first = await startHost(profile, key, seed, app)
  try {
    const before = fs.readFileSync(session)
    await first.call('failStorage', true)
    assert.equal((await first.call('state')).error, true)
    assert.deepEqual(fs.readFileSync(session), before)
    assert(!fs.existsSync(floor))
    await first.call('failStorage', false)
    assert.deepEqual((await first.call('state')).value, {connected:true, pending, history})
    assert.equal(fs.readFileSync(floor,'utf8'), String(generation))
    assert.deepEqual((await first.call('composerDrafts')).value, drafts)
    assert.deepEqual((await first.call('preferences')).value, preferences)
    await first.call('sessionCache', shared)
    assert.equal((await first.call('saveSessionCache', {...shared,value:item})).value, true)
    assert(!fs.readFileSync(session).includes(item.draft))
  } finally {
    await first.stop()
  }
  const stored = fs.readFileSync(session)
  const locked = await startHost(profile, cryptoAPI.randomBytes(32), false, app)
  try {
    assert.equal((await locked.call('state')).error, true)
    assert.deepEqual(fs.readFileSync(session), stored)
  } finally { await locked.stop() }
  const reopened = await startHost(profile, key, false, app)
  try {
    assert.deepEqual((await reopened.call('state')).value, {connected:true, pending, history})
    assert.deepEqual((await reopened.call('composerDrafts')).value, drafts)
    assert.deepEqual((await reopened.call('sessionCache', {...shared,writer:uuid()})).value, item)
    assert.equal((await reopened.call('saveSessionCache', {...shared,value:null})).error, true)
    assert.deepEqual((await reopened.call('sessionCache', {key:shared.key})).value, item)
  } finally { await reopened.stop() }
}

async function personalCloud(app: string) {
  const {cloud} = require(path.join(app, 'cloud.cjs')) as {cloud:Cloud}
  const token = uuid()
  let session: Session = {token, history:[]}
  const store = {read:()=>structuredClone(session), write:(s:Session)=>{ session=structuredClone(s) }}
  const bodies: string[] = []
  const calls: string[] = []
  const fresh = () => cloud(store, () => assert.fail('Unexpected browser'), async (url, init) => {
    assert.equal(init.headers.Authorization, 'Bearer '+token)
    assert.equal(init.redirect, 'error')
    const base = 'https://app.nuanced.dev/api/mew/v1'
    assert(url.startsWith(base+'/'))
    const route = init.method+' '+url.slice(base.length)
    calls.push(route)
    switch (route) {
      case 'POST /sessions': return new Response('missing', {status:404})
      case 'POST /runs':
        assert(init.body)
        bodies.push(init.body)
        if (bodies.length === 1) return new Response(null, {status:503})
        return Response.json({id:'run-1'})
      case 'GET /runs': return Response.json({runs:[{id:'run-1'}]})
      case 'GET /runs/run-1': return Response.json({status:'running'})
      case 'POST /runs/run-1/cancel': return Response.json({})
      default: throw Error('Unexpected cloud route')
    }
  })
  const api = fresh()
  await assert.rejects(api('session',{body:{op:'projects'}}), {status:404,unsupported:true})
  const request = {project:repository,prompt:'My private request'}
  await assert.rejects(api('start', request), {status:503})
  const pending = session.pending
  assert(pending?.requestId)
  const again = fresh()
  await assert.rejects(again('start',{...request,prompt:'Other text'}))
  assert.equal(bodies.length, 1)
  const result = await again('start', request)
  assert.deepEqual(result, {id:'run-1'})
  assert.deepEqual(bodies, [JSON.stringify(pending), JSON.stringify(pending)])
  assert.equal(session.pending, undefined)
  assert.deepEqual(await again('list'), [result])
  assert.deepEqual(await again('get', result), {status:'running'})
  await again('cancel', result)
  assert.deepEqual(calls,['POST /sessions','POST /runs','POST /runs','GET /runs',
                          'GET /runs/run-1','POST /runs/run-1/cancel'])
}

async function continuity(profile: string, app: string, generation: number) {
  await recover(profile, app, generation)
  await personalCloud(app)
}
module.exports = { continuity }
export type Continuity = { continuity:typeof continuity }
