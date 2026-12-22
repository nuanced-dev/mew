let localHome, revision = 0, projectList, mutations = 0
const localViews = new Map()
async function selectProject(action, id) {
  mode.value = 'Local'
  await syncHome(action, { id })
  $('write').checked = false
}
function threadControls(row, item, state) {
  const group = state.threadBooks?.[item.id] || { current: item.id, entries: [{ id: item.id, name: 'Original thread' }] }
  const active = group.entries.find(t => t.id === group.current)
  const details = element(row, 'details', '')
  element(details, 'summary', 'Thread · ' + active.name)
  if (state.runs.some(r => r.active && r.project === item.id)) {
    element(details, 'small', 'Finish the active task to change threads.')
    return
  }
  function change(action, extra = {}) {
    return syncHome(action, { id: item.id, current: group.current, ...extra })
  }
  const title = element(details, 'input', '')
  title.value = active.name
  title.maxLength = 100
  title.setAttribute('aria-label', 'Thread name')
  element(details, 'button', 'Rename thread', () => change('homeRenameThread', { thread: active.id, name: title.value }))
  element(details, 'button', 'Archive and start fresh', () => change('homeNewThread'))
  for (const entry of group.entries) {
    if (entry.id !== group.current)
      element(details, 'button', 'Restore ' + entry.name, () => change('homeRestoreThread', { thread: entry.id }))
  }
}
async function syncHome(action = 'homeState', args) {
  if (action === 'homeState' && mutations) return
  const current = ++revision
  if (action !== 'homeState') mutations++
  let state
  try { state = await call(action, args) }
  finally { if (action !== 'homeState') mutations-- }
  if (current < revision || !state?.projects) return
  if (!localHome) {
    $('automationModel').value = state.automationModel ?? ''
    $('childModel').value = state.childModel ?? ''
    $('approval').value = state.approval ?? 'on-request'
  }
  localHome = state
  renderJobs(state.automations || [])
  const signature = JSON.stringify([state.projects, state.selected, state.threadBooks, state.runs.filter(r => r.active).map(r => r.project)])
  if (signature !== projectList) {
    projectList = signature
    const list = $('localProjects')
    list.replaceChildren()
    for (const item of state.projects) {
      const row = element(list, 'div', '')
      const button = element(row, 'button', (item.id === state.selected ? '✓ ' : '') + item.name,
        () => selectProject('homeSelect', item.id))
      button.setAttribute('aria-pressed', String(item.id === state.selected))
      button.title = item.path || 'Persistent local conversation'
      if (item.path) {
        element(row, 'small', item.branch || item.path)
        threadControls(row, item, state)
        if (!item.source) element(row, 'button', 'New worktree', () => selectProject('homeTree', item.id))
        element(row, 'button', item.source ? 'Remove clean worktree' : 'Forget folder',
          () => selectProject('homeRemove', item.id))
      }
    }
  }
  if (mode.value === 'Local') {
    $('project').textContent = state.projects.find(item => item.id === state.selected)?.name
    $('send').textContent = state.runs.some(r => r.active && r.project === state.selected) ? 'Steer' : 'Send ↑'
  }
  for (const run of state.runs) {
    let view = localViews.get(run.id)
    if (!view) {
      view = card(run.prompt)
      view.details.hidden = true
      view.cancel = element(view.box, 'button', 'Cancel local task', () => syncHome('homeCancel', { id: run.id }))
      view.link = element($('runs'), 'button', run.name + ' · ' + run.prompt.slice(0, 40), () => openRun(view))
      localViews.set(run.id, view)
    }
    const group = state.threadBooks?.[run.project]
    view.box.hidden = !!group && !run.automation && (run.group ?? run.project) !== group.current
    view.box.firstChild.textContent = run.prompt
    view.label.dataset.tone = statusTone(run.status)
    view.label.textContent = run.name + ' · Local · ' + run.status
    view.result.textContent = run.output || run.progress || ''
    view.cancel.hidden = !run.active
    showQuestion(view, run, state.questions?.[run.id])
    reviewReply(run)
  }
  filterRuns()
  renderWork()
  renderToday(state.today)
}
window.onTodayChanged?.(() => {
  if (localHome) syncHome().catch(report)
})
async function sendLocal(prompt) {
  if (!localHome) await syncHome()
  const id = localHome.selected
  const running = localHome.runs.find(r => r.project === id && r.active)
  const revisionId = passage?.prompt === prompt && !passage.sent ? passage.id : undefined
  if (revisionId && running) throw Error('Finish this task before requesting a revision.')
  if (revisionId) { passage.sent = true; checkpoint() }
  if (running) await syncHome('homeSteer', { id: running.id, prompt })
  else await syncHome('homeStart', { id, current: id === 'home' ? undefined : localHome.threadBooks?.[id]?.current ?? id, prompt, revisionId, approval: $('approval').value, writable: !revisionId && $('write').checked, model: $('model').value.trim() })
}
setInterval(() => {
  if (localHome && !$('workspace').hidden) syncHome().catch(report)
}, 1800)

let editing, jobSignature
const days = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(day => {
  const label = element($('days'), 'label', day)
  const box = element(label, 'input', '')
  box.type = 'checkbox'
  return box
})
$('frequency').onchange = () => {
  for (const kind of ['interval', 'daily']) $(kind).hidden = $('frequency').value !== kind
}
function editJob(job = {}) {
  editing = job.id
  $('jobEditor').hidden = false
  $('jobProject').replaceChildren()
  for (const project of localHome.projects.filter(p => p.path && !p.source)) {
    const option = element($('jobProject'), 'option', project.name)
    option.value = project.id
    option.selected = project.id === (job.project || localHome.selected)
  }
  $('jobName').value = job.name || ''
  $('jobModel').value = job.model ?? $('childModel').value
  $('jobPrompt').value = job.prompt || ''
  $('frequency').value = job.schedule?.kind || 'manual'
  $('frequency').onchange()
  $('minutes').value = job.schedule?.everyMinutes || 60
  $('time').value = job.schedule?.time || '09:00'
  days.forEach((box, i) => { box.checked = (job.schedule?.days || [1,2,3,4,5]).includes(i) })
}
click('newJob', () => editJob())
click('dismissJob', () => { $('jobEditor').hidden = true })
click('saveJob', async () => {
  if (!$('jobProject').value) throw Error('Add a local repository under Projects first.')
  const kind = $('frequency').value
  const schedule = kind === 'manual' ? null : kind === 'interval' ?
    { kind, everyMinutes: Number($('minutes').value) } :
    { kind, time: $('time').value, days: days.flatMap((box, i) => box.checked ? [i] : []) }
  await syncHome('homeAutomation', { action: editing ? 'update_automation' : 'create_automation',
    id: editing, name: $('jobName').value, project: $('jobProject').value,
    model: $('jobModel').value, prompt: $('jobPrompt').value, schedule })
  $('jobEditor').hidden = true
})
function renderJobs(jobs) {
  const signature = JSON.stringify([jobs, localHome.automationModel])
  if (signature === jobSignature) return
  jobSignature = signature
  $('jobs').replaceChildren()
  const runIds = new Set(localHome.runs.map(r => r.id))
  for (const job of jobs) {
    const row = element($('jobs'), 'div', '')
    element(row, 'strong', job.name)
    element(row, 'small', (job.enabled ? job.description : 'Paused') +
      (job.next ? ' · Next ' + new Date(job.next).toLocaleString() : ''))
    const project = localHome.projects.find(p => p.id === job.project)
    element(row, 'small', (project?.path || 'Missing project') + ' · ' +
      (job.model || localHome.automationModel || 'Codex default'))
    element(row, 'p', job.prompt)
    const actions = element(row, 'div', '')
    actions.className = 'tools'
    const change = (action, patch) => syncHome('homeAutomation', { action, id: job.id, ...patch })
    element(actions, 'button', 'Run now', () => change('run_automation'))
    element(actions, 'button', 'Edit', () => editJob(job))
    element(actions, 'button', job.enabled ? 'Pause' : 'Resume', () => change('update_automation', { enabled: !job.enabled }))
    element(actions, 'button', 'Delete', () => change('delete_automation'))
    if (job.memory) {
      const notes = element(row, 'details', '')
      element(notes, 'summary', 'Notes for next run')
      element(notes, 'p', job.memory)
    }
    for (const run of job.history) {
      const status = element(row, 'small', new Date(run.at).toLocaleString() + ' · ' + run.trigger + ' · ' + run.status)
      status.dataset.tone = run.outcome === 'needs_input' ? 'warn' : statusTone(run.status)
      if (run.runId && runIds.has(run.runId))
        element(row, 'button', 'Open run', () => openRun(localViews.get(run.runId)))
      if (run.summary) element(row, 'p', run.outcome.replaceAll('_', ' ') + ' · ' + run.summary)
    }
  }
}
