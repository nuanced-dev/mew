const test = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const { pin, inventory, verifySource, sha } = require('../../../tools/ui.cts')
const { eligible, componentSource } = require('../channel.cjs')
const { advance, composer, revoke } = require('../preferences.cjs')
const { archive } = require('../release.cjs')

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
  const store = { read: () => structuredClone(session), write: value => Object.assign(session, value) }
  assert.throws(() =>
    composer(store, 'saveComposerDraft', { entry: ['bad', 'draft', 'file:///tmp', randomUUID()] })
  )
  assert.throws(() => composer(store, 'preference', { key: 'size', value: 'invalid' }))
  assert.deepEqual(session, before)
})

test('session outbox stays local to one account and conversation until cleared', () => {
  let state = { token: 'first', history: [] }
  const store = { read: () => state, write: value => { state = value } }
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

test('session routes use the paired cloud adapter and preserve individual runs on older servers', async () => {
  const token = randomUUID()
  const profile = { token, history: [], pending: { requestId: randomUUID() } }
  const before = structuredClone(profile)
  const body = { op: 'list', projectId: randomUUID() }
  let reply
  const invoke = require('../cloud.cjs').cloud(
    { read: () => profile, write: assert.fail },
    assert.fail,
    async (url, init) => {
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
    await assert.rejects(invoke('session', { body }), e => e.status === 404 && e.unsupported)
  }
  for (const type of ['application/problem+json', 'Application/JSON; charset=utf-8']) {
    reply = new Response('{}', { status:404, headers:{ 'Content-Type':type } })
    await assert.rejects(invoke('session', { body }), e => e.status === 404 && !e.unsupported)
  }
  reply = new Response(null, { status:403 })
  await assert.rejects(invoke('session', { body }), e => e.status === 403 && !e.unsupported)
  assert.deepEqual(await invoke('list'), [])
  for (const status of [401, 403, 404, 405, 501, 503]) {
    reply = Response.json({}, { status })
    await assert.rejects(invoke('session', { body }), e => e.status === status && !e.unsupported)
    assert.equal((await invoke('state')).connected, true)
  }
  reply = Response.json({ sessions: [] })
  assert.deepEqual(await invoke('session', { body }), { sessions: [] })
  assert.deepEqual(profile, before)
})

test('session cleanup requires confirmed scope and fences stale saves across grants', async () => {
  const projectId = randomUUID(), sessionId = randomUUID()
  const keys = [projectId + ':' + sessionId, projectId + ':' + randomUUID(), randomUUID() + ':' + randomUUID()]
  let profile = { token:randomUUID(), history:[], preferences:{ sharedProject:keys[1], size:'Large' },
    composerDrafts:[['local','personal']] }
  const store = { read:()=>profile, write:value=>{ profile=value },
    revoke:(project,room)=>revoke(store,project,room) }
  const writers = keys.map(() => randomUUID())
  function save(i) {
    composer(store,'saveSessionCache',{key:keys[i],writer:writers[i],value:{draft:'private',body:{requestId:randomUUID()}}})
  }
  keys.forEach((key,i) => { composer(store,'sessionCache',{key,writer:writers[i]}); save(i) })
  let reply, list = Response.json({sessions:[]})
  const invoke = require('../cloud.cjs').cloud(store,null,async (_,options) =>
    JSON.parse(options.body).op === 'list' ? list.clone() : reply)
  async function deny(op,status,error) {
    reply = Response.json({error},{status})
    await assert.rejects(invoke('session',{body:{op,projectId,sessionId}}),e=>e.status===status)
  }
  const unavailable = 'Session unavailable.'
  for (const [op,status,error] of [['read',503],['read',401,'Proxy'],['read',404,'Unknown route'],
    ['read',403],['checkpoint',404,unavailable],['invoke',403,'Permission denied.'],['projects',404,unavailable]]) {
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
