const test = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const { pin, inventory, verifySource, sha } = require('../tools/ui.cjs')
const { eligible, componentSource } = require('../channel.cjs')
const { advance, composer } = require('../preferences.cjs')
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
  composer(store, 'saveSessionCache', { key, value })
  assert.equal(composer(store, 'sessionCache', { key: randomUUID() + ':' + randomUUID() }), null)
  assert.equal(advance(state, { token: 'second' }).sessionCache, undefined)
  assert.deepEqual(advance(state, { token: 'first', history: [] }).sessionCache[key], value)
  assert.throws(() => composer(store, 'saveSessionCache', { key: '__proto__', value }))
  composer(store, 'saveSessionCache', { key, value: null })
  assert.equal(composer(store, 'sessionCache', { key }), null)
})
