const test: typeof import('node:test') = require('node:test')
const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const { randomUUID }: typeof import('node:crypto') = require('node:crypto')
const path: typeof import('node:path') = require('node:path')
const fs: typeof import('node:fs') = require('node:fs')
const os: typeof import('node:os') = require('node:os')
const { pin, inventory, verifySource, sha }: import('../tools/ui.cts').Ui = require('../../../tools/ui.cts')
const { eligible, componentSource }: import('../channel.cts').Channel = require('../channel.cjs')
const { advance, composer, revoke } = require('../preferences.cjs')
const { archive }: import('../release.cts').Release = require('../release.cjs')

test('shared channel refuses standalone, older UI, changed version pins and incomplete provenance', () => {
  const current = {
    version: '1.0.0',
    componentVersion: pin.version,
    componentRevision: pin.revision,
    renderer: 'shared',
    rendererGeneration: 2
  }
  const data = {
    ...current,
    version: '1.0.1',
    platform: 'darwin',
    arch: 'arm64',
    file: archive,
    revision: 'a'.repeat(40),
    size: 1,
    sha256: sha('archive'),
    runtimeSha256: sha('inventory')
  }
  assert.equal(eligible(current, data, data.version), data)
  for (const change of [
    { renderer: 'standalone' },
    { rendererGeneration: 1 },
    { version: current.version },
    { componentVersion: '0.1.0' },
    { componentRevision: 'b'.repeat(40) },
    { revision: 'main' },
    { runtimeSha256: undefined },
    { componentVersion: undefined },
    { componentRevision: 'latest' }
  ]) {
    const changed = { ...data, ...change }
    assert.throws(() => eligible(current, changed, changed.version))
  }
  const modules = ['react', 'react-dom', '@codemirror/view', '@codemirror/state'].map(name => ({
    name,
    license: 'MIT',
    version: pin.tools[name] || '1.0.0'
  }))
  const receipt = {
    package: pin,
    js: sha('scripts'),
    css: sha('styles'),
    diagrams: false,
    externalImports: [],
    modules,
    inputsSha256: pin.inputsSha256
  }
  assert(componentSource(receipt, pin.revision))
  for (const name of ['react', 'layout-base', 'mermaid', 'elkjs', 'cytoscape-fcose']) {
    assert(!componentSource({ ...receipt, modules: [...modules, { ...modules[0], name }] }, pin.revision))
  }
  assert(!componentSource({ ...receipt, package: { ...pin, license: 'UNLICENSED' } }, pin.revision))
  assert(!componentSource({ ...receipt, diagrams: true }, pin.revision))
  assert(!componentSource({ ...receipt, externalImports: ['mermaid'] }, pin.revision))
})

test('shared input verification refuses links, unknown source and missing versions', t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-input-'))
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }))
  fs.writeFileSync(path.join(folder, 'entry.js'), '')
  assert.throws(() => verifySource(folder), /UI source/)
  fs.symlinkSync('entry.js', path.join(folder, 'other.js'))
  assert.throws(() => inventory(folder), /link/)
})

test('confirmed cloud retry preserves edited drafts and cannot clear another destination', () => {
  const project = 'https://github.com/example/project'
  const draft = ['cloud', 'Keep this', project, randomUUID()]
  const local = ['home', 'Keep this', null, randomUUID()]
  const pending = { project, prompt: draft[1], requestId: randomUUID() }
  const before = { token: randomUUID(), history: [], composerDrafts: [draft, local] }
  const request = { ...before, pending }
  const sending = { ...request, ...advance(before, request) }
  const confirmed = { token: before.token, history: [pending] }
  assert.equal(sending.sendingDraft, draft[3])
  assert.deepEqual(advance(sending, confirmed).composerDrafts, [local])
  const edit = ['cloud', 'Keep this', project, randomUUID()]
  assert.deepEqual(advance({ ...sending, composerDrafts: [edit, local] }, confirmed).composerDrafts, [edit, local])
  assert.deepEqual(advance(sending, { ...confirmed, token: randomUUID() }), {})
  assert.deepEqual(advance(sending, { ...confirmed, history: [] }).composerDrafts, [draft, local])
  const session = structuredClone(before)
  const store = { read: () => structuredClone(session), write: (value:object) => Object.assign(session, value) }
  assert.throws(() =>
    composer(store, 'saveComposerDraft', { entry: ['bad', 'draft', 'file:///tmp', randomUUID()] })
  )
  assert.throws(() => composer(store, 'preference', { key: 'size', value: 'invalid' }))
  assert.deepEqual(session, before)
})

test('session outbox stays local to one account and conversation until cleared', () => {
  let state = { token: 'first', history: [] }
  const store = { read: () => state, write: (value:typeof state) => { state = value } }
  const key = randomUUID() + ':' + randomUUID()
  const value = { draft: 'local draft', body: { requestId: randomUUID() } }
  const writer = randomUUID()
  composer(store, 'sessionCache', { key, writer })
  composer(store, 'saveSessionCache', { key, writer, value })
  assert.equal(composer(store, 'sessionCache', { key: randomUUID() + ':' + randomUUID() }), null)
  assert.equal(advance(state, { token: 'second' }).sessionCache, undefined)
  assert.deepEqual(advance(state, { token: 'first', history: [] }).sessionCache[key], value)
  assert.throws(() => composer(store, 'saveSessionCache', { key: '__proto__', value }))
  composer(store, 'saveSessionCache', { key, writer, value: null })
  assert.equal(composer(store, 'sessionCache', { key }), null)
})

function cloudError(error:unknown):error is Error & {status:number,unsupported?:boolean} {
  return error instanceof Error && 'status' in error && typeof error.status === 'number'
}

test('session routes use the paired cloud adapter and preserve individual runs on older servers', async () => {
  const token = randomUUID()
  const profile = { token, history: [], pending: { requestId: randomUUID() } }
  const before = structuredClone(profile)
  const body = { op: 'list', projectId: randomUUID() }
  let reply:Response
  const invoke = require('../cloud.cjs').cloud(
    { read: () => profile, write: assert.fail },
    assert.fail,
    async (url:string, init:{headers:Record<string,string>,redirect:string,method:string,body:string}) => {
      assert.equal(init.headers.Authorization, 'Bearer ' + token)
      assert.equal(init.redirect, 'error')
      if (url === 'https://app.nuanced.dev/api/mew/v1/runs') {
        assert.equal(init.method, 'GET')
        return Response.json({ runs: [] })
      }
      assert.equal(url, 'https://app.nuanced.dev/api/mew/v1/sessions')
      assert.equal(init.method, 'POST')
      assert.deepEqual(JSON.parse(init.body), body)
      return reply
    }
  )
  for (const type of [undefined, 'text/html; charset=utf-8', 'text/plain', 'application/octet-stream']) {
    reply = new Response(null, { status:404, headers:type ? { 'Content-Type':type } : {} })
    await assert.rejects(invoke('session', { body }), e => cloudError(e) && e.status === 404 && e.unsupported)
  }
  for (const type of ['application/problem+json', 'Application/JSON; charset=utf-8']) {
    reply = new Response('{}', { status:404, headers:{ 'Content-Type':type } })
    await assert.rejects(invoke('session', { body }), e => cloudError(e) && e.status === 404 && !e.unsupported)
  }
  reply = new Response(null, { status:403 })
  await assert.rejects(invoke('session', { body }), e => cloudError(e) && e.status === 403 && !e.unsupported)
  assert.deepEqual(await invoke('list'), [])
  for (const status of [401, 403, 404, 405, 501, 503]) {
    reply = Response.json({}, { status })
    await assert.rejects(invoke('session', { body }), e => cloudError(e) && e.status === status && !e.unsupported)
    assert.equal((await invoke('state')).connected, true)
  }
  reply = Response.json({ sessions: [] })
  assert.deepEqual(await invoke('session', { body }), { sessions: [] })
  assert.deepEqual(profile, before)
})

test('session cleanup requires confirmed scope and fences stale saves across grants', async () => {
  const projectId = randomUUID(), sessionId = randomUUID()
  const keys = [projectId + ':' + sessionId, projectId + ':' + randomUUID(), randomUUID() + ':' + randomUUID()]
  let profile = { sessionCache:{} as Record<string,unknown>, token:randomUUID(), history:[], preferences:{ sharedProject:keys[1], size:'Large' },
    composerDrafts:[['local','personal']] }
  const store = { read:()=>profile, write:(value:typeof profile)=>{ profile=value },
    revoke:(project:string,room?:string)=>revoke(store,project,room) }
  const writers = keys.map(() => randomUUID())
  function save(i:number) {
    composer(store,'saveSessionCache',{key:keys[i],writer:writers[i],value:{draft:'private',body:{requestId:randomUUID()}}})
  }
  keys.forEach((key,i) => { composer(store,'sessionCache',{key,writer:writers[i]}); save(i) })
  let reply:Response, list = Response.json({sessions:[]})
  const invoke = require('../cloud.cjs').cloud(store,null,async (_:string,options:{body:string}) =>
    JSON.parse(options.body).op === 'list' ? list.clone() : reply)
  async function deny(op:string,status:number,error?:string) {
    reply = Response.json({error},{status})
    await assert.rejects(invoke('session',{body:{op,projectId,sessionId}}),e=>cloudError(e) && e.status===status)
  }
  const unavailable = 'Session unavailable.'
  for (const [op,status,error] of [['read',503],['read',401,'Proxy'],['read',404,'Unknown route'],
    ['read',403],['checkpoint',404,unavailable],['invoke',403,'Permission denied.'],['projects',404,unavailable]] as const) {
    await deny(op,status,error)
    assert.deepEqual(Object.keys(profile.sessionCache),keys)
  }
  await deny('read',404,unavailable)
  assert.deepEqual(Object.keys(profile.sessionCache),keys.slice(1))
  assert.equal(profile.preferences.sharedProject,keys[1])
  assert.throws(()=>save(0))
  composer(store,'sessionCache',{key:keys[0],writer:randomUUID()})
  assert.throws(()=>save(0))
  list = Response.json({error:unavailable},{status:404})
  await deny('read',404,unavailable)
  assert.deepEqual(Object.keys(profile.sessionCache),[keys[2]])
  assert.equal(profile.preferences.sharedProject,'')
  assert.throws(()=>save(1))
  save(2)
  await deny('projects',401,'Session is invalid.')
  assert.deepEqual(profile.sessionCache,{})
  assert.throws(()=>save(2))
  assert.equal(profile.preferences.size,'Large')
  assert.deepEqual(profile.composerDrafts,[['local','personal']])
})

test('local speed belongs to the thread and incompatible choices stay cleared after model changes', () => {
  let session = {token:randomUUID(), history:[]}
  const store = {read:() => session, write:(next:typeof session) => { session = structuredClone(next) }}
  const project = 'speed.' + randomUUID()
  const save = (key:string, value:string, supportsUltrafast = false) =>
    composer(store, 'preference', {key, value, supportsFast:true, supportsUltrafast})
  assert.throws(() => save('speed.home','priority'))
  assert.throws(() => save('speed.cloud','fast'))
  save('speed.home','ultrafast')
  save(project,'fast')
  save('reasoning.a','high')
  save('model','b')
  assert.deepEqual(save('model','a',true), {model:'a', [project]:'fast', 'reasoning.a':'high'})
  assert.deepEqual(save(project,'flex'), {model:'a', 'reasoning.a':'high'})
})
