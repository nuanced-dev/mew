const fs: typeof import('node:fs') = require('node:fs')
const test: typeof import('node:test') = require('node:test')
const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const { disposable }: import('./disposable.cts').Disposable = require('./disposable.cjs')
const { normalizeAutomationSchedule, nextAutomationOccurrence }: import('../schedule.cts').Scheduler = require('../schedule.cjs')
test('P0 local calendar and interval limits', () => {
  const due = nextAutomationOccurrence({ kind: 'daily', time: '09:00', days: [1] }, new Date(2026, 11, 21, 9).getTime())
  assert.equal(due, new Date(2026, 11, 28, 9).getTime())
  for (const everyMinutes of [14, 10081]) assert.equal(typeof normalizeAutomationSchedule({ kind: 'interval', everyMinutes }), 'string')
})
test('Home automation approval, scheduling, overlap, missed window, pause and deletion', async t => {
  const app = disposable()
  t.after(app.close)
  const { selected } = await app.invoke('homeAdd')
  await app.invoke('homeStart', { id: 'home', prompt: 'Schedule a count' })
  const draft = { name: 'Pears', project: selected, prompt: 'Count trees', schedule: { kind: 'interval', everyMinutes: 15 } }
  app.approval = 0
  await assert.rejects(app.tool('create_automation', draft))
  app.approval = 1
  const { id, next } = await app.tool('create_automation', draft)
  app.time = next
  await Promise.all([app.invoke('homeState'), app.invoke('homeState')])
  app.time += 900000
  let state = await app.invoke('homeState')
  assert.equal(state.runs.length, 2)
  assert.equal(state.automations[0].history[0].status, 'Skipped overlap')
  app.complete = true
  await app.invoke('homeState')
  app.time += 86400000
  state = await app.invoke('homeState')
  assert.equal(state.automations[0].history[0].status, 'Skipped missed run')
  await app.tool('update_automation', { id, enabled: false })
  app.restart()
  assert.equal((await app.invoke('homeState')).automations[0].enabled, false)
  await app.invoke('homeAutomation', { action: 'run_automation', id })
  assert.equal((await app.invoke('homeState')).runs.length, 3)
  await app.invoke('homeAutomation', { action: 'delete_automation', id })
  assert.equal((await app.invoke('homeState')).automations.length, 0)
})

test('automation memory survives restart, is isolated per job and a report seals the run', async t => {
  const app = disposable()
  t.after(app.close)
  const { selected: project } = await app.invoke('homeAdd')
  const draft = { name: 'Tree count', project, prompt: 'Inspect the orchard', action: 'create_automation' }
  const { automations } = await app.invoke('homeAutomation', draft)
  const run = { id: automations[0].id, action: 'run_automation' }
  await app.invoke('homeAutomation', run)
  assert(app.worker?.tool)
  const { tool } = app.worker
  assert.throws(() => tool('update_automation_memory', { memory: 'x'.repeat(8001) }))
  tool('update_automation_memory', { memory: 'Previous count was three.' })
  tool('report_automation_result', { outcome: 'needs_input', summary: 'Count new trees?' })
  assert.throws(() => tool('report_automation_result', { outcome: 'findings', summary: 'Second result' }))
  app.complete = true
  const { runs } = await app.invoke('homeState')
  assert.equal(runs.at(-1)!.output, 'Three pear trees')
  assert.equal(runs.at(-1)!.report?.summary, 'Count new trees?')
  app.restart()
  await app.invoke('homeAutomation', run)
  assert.equal(app.worker.memory, 'Previous count was three.')
  const other = await app.invoke('homeAutomation', { ...draft, name: 'Other' })
  await app.invoke('homeAutomation', { ...run, id: other.automations[1].id })
  assert.equal(app.worker.memory, undefined)
})

test('editing keeps cadence and scheduled model defaults stay independent across restart', async t => {
  const app = disposable()
  t.after(app.close)
  const { selected: project } = await app.invoke('homeAdd')
  await app.invoke('homePreferences', { model: 'child', automationModel: 'scheduled' })
  const { automations: [job] } = await app.invoke('homeAutomation', { action: 'create_automation',
    project, prompt: 'Check', name: 'Count', schedule: { kind: 'interval', everyMinutes: 30 } })
  app.time += 1000
  const patch = { action: 'update_automation', id: job.id }
  const state = await app.invoke('homeAutomation', { ...patch, name: 'Renamed' })
  assert.equal(state.automations[0].next, job.next)
  app.restart()
  assert(job.next)
  app.time = job.next
  app.complete = true
  await app.invoke('homeState')
  assert.equal(app.started?.model, 'scheduled')
  await app.invoke('homeAutomation', { ...patch, model: 'override' })
  await app.invoke('homeAutomation', { action: 'run_automation', id: job.id })
  assert.equal(app.started?.model, 'override')
})

test('moving a job to another project detaches history and notes while keeping original results', async t => {
  const app = disposable()
  t.after(app.close)
  const { selected: project } = await app.invoke('homeAdd')
  const { automations: [job] } = await app.invoke('homeAutomation', {
    action: 'create_automation', name: 'Orchard', prompt: 'Check', project })
  app.complete = app.demoReport = true
  await app.invoke('homeAutomation', { action: 'run_automation', id: job.id })
  app.folder = app.root + '/Other'
  fs.mkdirSync(app.folder)
  const other = await app.invoke('homeAdd')
  const moved = await app.invoke('homeAutomation', { action: 'update_automation', id: job.id, project: other.selected })
  assert.equal(moved.automations[0].memory, undefined)
  assert.deepEqual(moved.automations[0].history, [])
  assert.equal(moved.runs[0].report?.outcome, 'findings')
})
