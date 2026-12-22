const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { disposable } = require('./disposable.cjs')

test('Home approves managed work, tracks concurrent projects and recovers interrupted runs', async t => {
  const app = disposable()
  t.after(app.close)
  const { selected } = await app.invoke('homeAdd')
  await app.invoke('homeStart', { id: 'home', prompt: 'Inspect the orchard' })
  app.approval = 0
  const task = { project: selected, prompt: 'Read README' }
  await assert.rejects(app.tool('dispatch_local', task))
  app.approval = 1
  const run = await app.tool('dispatch_local', task)
  assert.equal((await app.tool('list_tasks')).length, 2)
  await app.tool('steer_task', { id: run.id, prompt: 'Count trees' })
  await app.tool('cancel_task', { id: run.id })
  app.restart()
  const state = await app.invoke('homeState')
  assert.match(state.runs[0].status, /Interrupted/)
  assert.match(state.runs[1].prompt, /Count trees/)
  const tree = state.projects.at(-1)
  assert.equal(tree.base, app.git('rev-parse', 'HEAD').trim())
  fs.writeFileSync(tree.path + '/note.md', 'unsaved')
  await assert.rejects(app.invoke('homeRemove', { id: tree.id }))
  fs.unlinkSync(tree.path + '/note.md')
  await app.invoke('homeRemove', { id: tree.id })
  assert.equal(fs.existsSync(tree.path), false)
  assert.ok(app.git('branch', '--list', tree.branch).includes(tree.branch))
})

test('Today shares atomic edits with Home, scoped by session and local day', async t => {
  const app = disposable()
  const other = disposable()
  t.after(app.close)
  t.after(other.close)
  const { selected } = await app.invoke('homeAdd')
  const { today } = await app.invoke('homeStart', { id:'home', prompt:'Priorities' })
  const draft = await app.tool('update_priorities', { revision:today.revision,
    changes:['One','Two','one'].map(title => ({ action:'add', title })) })
  assert.equal(draft.items.length, 2)
  const id = draft.items[1].id
  const { runs } = await app.invoke('homeStart', { id:selected, prompt:'Inspect' })
  const changes = [{ action:'complete', id, done:true }, { action:'move', id, position:1 },
    { action:'edit', id, title:'First' }, { action:'link', id, run:runs[1].id }]
  await assert.rejects(app.invoke('homePriorities', {revision:today.revision, changes}))
  await assert.rejects(app.tool('update_priorities', {revision:draft.revision, changes:[...changes, {action:'edit', id, title:' '}]}))
  assert.deepEqual(await app.tool('read_priorities'), draft)
  await app.invoke('homePriorities', {revision:draft.revision, changes})
  const current = await app.tool('read_priorities')
  assert.deepEqual(current.items[0], { id, title:'First', done:true, run:runs[1].id })
  assert.equal((await other.invoke('homeState')).today.items.length, 0)
  app.restart()
  await assert.rejects(app.tool('read_priorities'))
  assert.deepEqual((await app.invoke('homeState')).today, current)
  app.time += 86400000
  assert.equal((await app.invoke('homeState')).today.items.length, 0)
  await assert.rejects(app.invoke('homePriorities', {revision:current.revision, changes}))
})

test('Today rolls back on storage failure and never dispatches a task', async () => {
  const supervisor = require('../home.cjs').home('', {}, undefined, () => { throw Error('storage unavailable') })
  const before = await supervisor.invoke('homeState')
  await assert.rejects(supervisor.invoke('homePriorities', {
    revision: before.today.revision, changes: [{ action:'add', title:'Start deployment' }]
  }), /storage unavailable/)
  const after = await supervisor.invoke('homeState')
  assert.deepEqual(after.today, before.today)
  assert.deepEqual(after.runs, [])
  supervisor.stop()
})
