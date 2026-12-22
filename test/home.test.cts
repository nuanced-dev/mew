const test: typeof import('node:test') = require('node:test')
const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const fs: typeof import('node:fs') = require('node:fs')
const { disposable }: import('./disposable.cts').Disposable = require('./disposable.cjs')

test('project selection persists without polling workers and the next tick still updates them', async t => {
  const saved = { projects: [{ id: 'orchard', name: 'Orchard', path: process.cwd() }], selected: 'home', runs: [], sessions: {} }
  let polls = 0, finished = false
  const writes: string[] = []
  const supervisor = require('../home.cjs').home('', {}, saved, (state: import('../home-types').Home) => writes.push(state.selected), () => ({
    stop() {},
    async invoke(action: string) {
      if (action === 'localState') polls++
      return finished ? { active: false, status: 'completed', output: 'Done' } : { active: true, status: 'Running' }
    }
  }))
  t.after(supervisor.stop)
  await supervisor.invoke('homeStart', { id: 'home', prompt: 'Read the notes' })
  await supervisor.invoke('homeStart', { id: 'orchard', prompt: 'Check the list' })
  const before = polls
  writes.length = 0
  const state = await supervisor.invoke('homeSelect', { id: 'orchard' })
  assert.equal(state.selected, 'orchard')
  assert.deepEqual(writes, ['orchard'])
  assert.equal(polls, before)
  assert.equal(state.runs.filter((run: import('../home-types').Run) => run.active).length, 2)
  finished = true
  await supervisor.tick()
  assert.equal(polls, before + 2)
  assert.deepEqual((await supervisor.invoke('homeState')).runs.map((run: import('../home-types').Run) => run.output), ['Done', 'Done'])
})

test('failed or invalid project selection leaves the previous destination intact', async t => {
  const repository = 'https://github.com/example/orchard'
  const saved = { projects: [{ id: 'orchard', name: 'Orchard' }], selected: 'home', repository, runs: [], sessions: {} }
  let fail = true
  const supervisor = require('../home.cjs').home('', {}, saved, () => {
    if (fail) throw Error('storage unavailable')
  })
  t.after(supervisor.stop)
  await assert.rejects(supervisor.invoke('homeSelect', { id: 'orchard' }), /storage unavailable/)
  fail = false
  await assert.rejects(supervisor.invoke('homeSelect', { id: 'missing' }))
  await assert.rejects(supervisor.invoke('homeStart', { id:'orchard', prompt:'No folder' }))
  const before = await supervisor.invoke('homeState')
  assert.equal(before.selected, 'home')
  assert.equal(before.repository, repository)
  const after = await supervisor.invoke('homeSelect', { id: 'orchard' })
  assert.equal(after.selected, 'orchard')
  assert.equal(after.repository, undefined)
})

test('Home offers only local Git roots and rechecks the destination after approval', async t => {
  const app = disposable()
  t.after(app.close)
  const { selected } = await app.invoke('homeAdd')
  await app.invoke('homeStart', { id: 'home', prompt: 'Review the orchard' })
  app.folder = app.root + '/notes'
  fs.mkdirSync(app.folder)
  const notes = (await app.invoke('homeAdd')).selected
  const eligible = async () => (await app.tool('list_projects')).filter(p => p.canDispatchLocal).map(p => p.id)
  assert.deepEqual(await eligible(), [selected])
  const task = { project: selected, prompt: 'Review Cloud settings locally' }
  for (const project of ['home', notes, 'missing', undefined]) {
    await assert.rejects(app.tool('dispatch_local', { ...task, project }), /list_projects/)
  }
  await assert.rejects(app.tool('dispatch_local', { ...task, prompt: '  ' }), /prompt/)
  assert.equal(app.approvals.length, 0)
  const repository = 'https://github.com/example/orchard'
  app.onApproval = () => app.invoke('homeExecution', { id: selected, repository })
  await assert.rejects(app.tool('dispatch_local', task), /list_projects/)
  assert.equal(app.approvals.length, 1)
  assert.deepEqual(await eligible(), [])
  await assert.rejects(app.tool('dispatch_local', task), /list_projects/)
  assert.equal(app.approvals.length, 1)
  assert.equal(fs.existsSync(app.root + '/worktrees'), false)
  assert.equal((await app.tool('list_tasks')).length, 1)
})

test('Home stops after declined or failed delegation and directs Cloud work to Projects', async t => {
  const app = disposable()
  t.after(app.close)
  const { selected } = await app.invoke('homeAdd')
  await app.invoke('homeStart', { id: 'home', prompt: 'Review the orchard' })
  assert.match(app.instructions(), /Cloud.*Projects.*Use for cloud runs/)
  assert.match(app.instructions(), /failed or declined.*stop.*mkdir.*app storage/i)
  const task = { project: selected, prompt: 'Review the orchard' }
  app.approval = 0
  await assert.rejects(app.tool('dispatch_local', task), /stop.*app storage/i)
  assert.equal(app.approvals[0].defaultId, 0)
  assert.equal(app.approvals[0].cancelId, 0)
  assert.equal(fs.existsSync(app.root + '/worktrees'), false)
  fs.writeFileSync(app.root + '/worktrees', 'Block creation')
  app.approval = 1
  await assert.rejects(app.tool('dispatch_local', task), /stop.*app storage/i)
  assert.equal(app.approvals.length, 2)
  assert.equal((await app.tool('list_tasks')).length, 1)
  assert.equal(fs.existsSync(app.root + '/Home'), false)
})

test('Home approves managed work, tracks concurrent projects and recovers interrupted runs', async t => {
  const app = disposable()
  t.after(app.close)
  const { selected } = await app.invoke('homeAdd')
  await app.invoke('homeStart', { id: 'home', prompt: 'Inspect the orchard' })
  app.approval = 0
  const task = { project: selected, prompt: 'Read README for Cloud settings locally' }
  await assert.rejects(app.tool('dispatch_local', task))
  app.approval = 1
  const run = await app.tool('dispatch_local', task)
  assert.equal(run.prompt, task.prompt)
  assert.equal(app.started?.writable, true)
  await assert.rejects(app.tool('dispatch_local', { ...task, project: run.project }), /list_projects/)
  assert.equal(app.approvals.length, 2)
  assert.equal((await app.tool('list_tasks')).length, 2)
  await app.tool('steer_task', { id: run.id, prompt: 'Count trees' })
  await app.tool('cancel_task', { id: run.id })
  app.restart()
  const state = await app.invoke('homeState')
  assert.match(state.runs[0].status, /Interrupted/)
  assert.match(state.runs[1].prompt, /Count trees/)
  const tree = state.projects.at(-1)
  assert(tree?.path && tree.branch)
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

test('project starts refuse missing folders and symlinks into app storage',async t=>{
  const app = disposable()
  t.after(app.close)
  const {selected} = await app.invoke('homeAdd')
  const start = () => app.invoke('homeStart',{id:selected,current:selected,prompt:'Inspect'})
  fs.renameSync(app.root+'/Orchard',app.root+'/Moved')
  await assert.rejects(start)
  fs.mkdirSync(app.root+'/Home')
  fs.symlinkSync(app.root+'/Home',app.root+'/Orchard')
  await assert.rejects(start)
  app.folder = app.root+'/Home'
  await assert.rejects(app.invoke('homeAdd'))
  assert.equal(app.started,undefined)
})
