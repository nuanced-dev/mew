const test: typeof import('node:test') = require('node:test')
const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const fs: typeof import('node:fs') = require('node:fs')
const path: typeof import('node:path') = require('node:path')
const { writing } = require('../writing.cjs')
const { disposable }: import('./disposable.cts').Disposable = require('./disposable.cjs')

function fixture(t: import('node:test').TestContext) {
  const app = disposable()
  t.after(app.close)
  const file = path.join(app.root, 'Orchard', 'README.md')
  const copy = path.join(app.root, 'Other.md')
  const dialog = {
    showOpenDialog: async () => ({ filePaths: [file] }),
    showSaveDialog: async () => ({ filePath: copy })
  }
  const store = {
    value: {} as import('../writing.cts').Records,
    read: () => structuredClone(store.value),
    write: (value: import('../writing.cts').Records) => { store.value = structuredClone(value) }
  }
  const restart = () => writing(dialog, store)
  return { store, restart, file, copy, dialog }
}

test('draft and review survive restart, scoped search and external edits without replacing the disk version', async t => {
  const { file, restart, copy, dialog } = fixture(t)
  const original = restart()
  const { id } = await original('openMarkdown')
  const review = { comments: [{ quote: 'trees', messages: ['Check', 'Harvest'], resolved: true }], note: 'Still typing' }
  await original('draftMarkdown', { id, draft: 'Pears', review })
  fs.writeFileSync(file, 'External')
  const edit = restart()
  const [result] = await edit('searchMarkdown', { query: 'HARVEST' })
  assert.equal(result.dirty, true)
  assert.deepEqual(await edit('searchMarkdown', { query: 'External' }), [])
  await assert.rejects(writing(dialog)('recoverMarkdown', { key: result.key }))
  const cached = await edit('recoverMarkdown', result)
  assert.deepEqual(cached.review, review)
  assert.equal(cached.draft, 'Pears')
  await assert.rejects(edit('saveMarkdown', { ...cached, content: 'Overwrite' }))
  await edit('copyMarkdown', { id: cached.id, content: cached.draft })
  assert.equal(fs.readFileSync(copy, 'utf8'), 'Pears')
  await assert.rejects(edit('copyMarkdown', { id: cached.id, content: 'Overwrite' }))
  const conflict = await edit('openMarkdown')
  assert.equal(conflict.conflict, true)
  assert.equal(conflict.disk, 'External')
  await assert.rejects(edit('saveMarkdown', { ...conflict, content: 'Overwrite' }))
  await assert.rejects(edit('draftMarkdown', { id, draft: 'Wrong session', review }))
  const resolved = await edit('takeDiskMarkdown', conflict)
  assert.equal(resolved.versions[0].text, 'Pears')
  await edit('saveMarkdown', { ...resolved, content: 'Merged' })
  const after = await restart()('openMarkdown')
  assert.equal(after.original, 'Merged')
  assert.deepEqual(after.versions.map((v:{text:string}) => v.text), ['External', 'Pears'])
  assert.deepEqual(after.review, review)
})

test('save fails closed on unwritable, linked, replaced and stale files or unavailable storage', async t => {
  const { file, copy, store, restart } = fixture(t)
  const edit = restart()
  const opened = await edit('openMarkdown')
  const save = () => edit('saveMarkdown', { ...opened, content: 'Replace' })
  fs.chmodSync(file, 0o400)
  await assert.rejects(save())
  fs.chmodSync(file, 0o644)
  fs.linkSync(file, copy)
  await assert.rejects(save())
  fs.unlinkSync(copy)
  fs.renameSync(file, copy)
  fs.symlinkSync(copy, file)
  await assert.rejects(save())
  await assert.rejects(edit('openMarkdown'))
  fs.unlinkSync(file)
  fs.copyFileSync(copy, file)
  await assert.rejects(save())
  const current = await edit('openMarkdown')
  store.write = () => { throw Error('disk full') }
  await assert.rejects(edit('saveMarkdown', { ...current, content: 'Lost' }), /disk full/)
  assert.equal(fs.readFileSync(file, 'utf8'), opened.original)
  await edit('clear')
  await assert.rejects(edit('takeDiskMarkdown', current))
})

test('project thread archive, rename and restore persist without starting work or crossing projects', async t => {
  const app = disposable()
  t.after(app.close)
  const { selected: id } = await app.invoke('homeAdd')
  const base = { id, current: id, thread: id }
  await app.invoke('homeStart', { id, prompt: 'First' })
  await assert.rejects(app.invoke('homeNewThread', base))
  app.complete = true
  await app.invoke('homeState')
  await app.invoke('homeRenameThread', { ...base, name: 'Original task' })
  const state = await app.invoke('homeNewThread', base)
  const current = state.threadBooks[id].current
  await assert.rejects(app.invoke('homeNewThread', base))
  await assert.rejects(app.invoke('homeNewThread', { id: 'home', current: 'home' }))
  await assert.rejects(app.invoke('homeStart', { ...base, prompt: 'Stale' }))
  await app.invoke('homeStart', { id, current, prompt: 'Second' })
  app.restart()
  const restored = await app.invoke('homeRestoreThread', { ...base, current })
  assert.equal(restored.threadBooks[id].current, id)
  assert.equal(restored.threadBooks[id].entries[0].name, 'Original task')
  assert.deepEqual(restored.runs.map((r:import('../home-types').Run) => r.group), [id, current])
  app.folder = app.root + '/Other'
  fs.mkdirSync(app.folder)
  const { selected: other } = await app.invoke('homeAdd')
  await assert.rejects(app.invoke('homeRestoreThread', { id: other, current: other, thread: id }))
})

test('synthetic app restart retains recovery through session writes and isolates sign-out', async () => {
  await require('./profile.cjs').migration(path.resolve(__dirname, '..'))
})

test('file review binds acceptance to the latest disk bytes and saves the last draft in History', async t => {
  const { file, restart } = fixture(t)
  const edit = restart()
  const { id } = await edit('openMarkdown')
  const review = { comments: [], annotations: [{ quote: 'Line', messages: [{ text: 'Check the first line' }] }] }
  await edit('draftMarkdown', { id, draft: 'Line one', review })
  fs.writeFileSync(file, 'Version one')
  const first = await edit('compareMarkdown', { id })
  assert.deepEqual(first, { conflict: true, disk: 'Version one' })
  await edit('draftMarkdown', { id, draft: 'Line one revised', review })
  fs.writeFileSync(file, 'Version two')
  await assert.rejects(edit('takeDiskMarkdown', { id, ...first }))
  const second = await edit('compareMarkdown', { id })
  await assert.rejects(edit('takeDiskMarkdown', { id, ...first }))
  const result = await edit('takeDiskMarkdown', { id, ...second })
  assert.equal(result.versions[0].text, 'Line one revised')
  assert.equal(result.original, 'Version two')
  assert.equal(fs.readFileSync(file, 'utf8'), 'Version two')
  assert.equal((await restart()('searchMarkdown', { query: 'check the first line' })).length, 1)
})
