let localHome, revision = 0, projectList, mutations = 0
const localViews = new Map()
async function selectProject(action, id) {
  $('write').checked = false
  await syncHome(action, { id })
}
function destination(state = localHome) {
  if (!state) return {}
  if (state.repository) return { repository: state.repository }
  const item = state.projects.find(p => p.id === state.selected)
  const running = state.runs.find(r => r.active && r.project === item.id)
  return { item, running, repository: running ? undefined : item.repository }
}
function executionSettings(row, item, state) {
  const details = element(row, 'details', '')
  element(details, 'summary', 'Execution · ' + (item.repository || 'Local'))
  if (state.runs.some(r => r.active && r.project === item.id)) {
    element(details, 'small', 'Finish the local task to change execution.')
    return
  }
  const label = element(details, 'label', 'Public GitHub repository for cloud messages')
  const input = element(label, 'input', '')
  input.type = 'url'
  input.placeholder = 'https://github.com/owner/repo'
  input.value = item.repository || ''
  function save(repository) {
    return syncHome('homeExecution', { id: item.id, repository })
  }
  element(details, 'button', 'Use cloud for messages', () => {
    const url = input.value.trim().replace(/\/$/, '')
    if (!url) return report(Error('Enter a public GitHub repository URL.'))
    return save(url)
  })
  if (item.repository) element(details, 'button', 'Use local folder', () => save(''))
  element(details, 'small', 'Cloud runs receive only your message. Folder tools and automations stay local.')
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
  if (current < revision || !state?.projects) return state
  if (!localHome) {
    $('automationModel').value = state.automationModel ?? ''
    $('childModel').value = state.childModel ?? ''
    $('approval').value = state.approval ?? 'on-request'
  }
  if (localHome && (localHome.selected !== state.selected || localHome.repository !== state.repository ||
      destination().repository !== destination(state).repository)) {
    $('notice').textContent = ''
    $('write').checked = false
  }
  localHome = state
  remember(state.repository)
  renderJobs(state.automations || [])
  const signature = JSON.stringify([state.projects, state.selected, state.repository, state.threadBooks, state.runs.filter(r => r.active).map(r => r.project)])
  if (signature !== projectList) {
    projectList = signature
    const list = $('localProjects')
    list.replaceChildren()
    for (const item of state.projects) {
      const row = element(list, 'div', '')
      const button = element(row, 'button', (!state.repository && item.id === state.selected ? '✓ ' : '') + item.name,
        () => selectProject('homeSelect', item.id))
      button.setAttribute('aria-pressed', String(!state.repository && item.id === state.selected))
      button.title = item.path || 'Persistent local conversation'
      if (item.path) {
        element(row, 'small', item.branch || item.path)
        if (!item.source) executionSettings(row, item, state)
        threadControls(row, item, state)
        if (!item.source) element(row, 'button', 'New worktree', () => selectProject('homeTree', item.id))
        element(row, 'button', item.source ? 'Remove clean worktree' : 'Forget folder',
          () => selectProject('homeRemove', item.id))
      }
    }
  }
  const { item, running, repository } = destination()
  $('project').textContent = repository ? 'GitHub · ' + repository.replace('https://github.com/', '') : item.name
  $('send').textContent = running ? 'Steer' : 'Send ↑'
  for (const run of state.runs) {
    let view = localViews.get(run.id)
    if (!view) {
      view = card(run.prompt, run.at)
      view.details.hidden = true
      view.cancel = element(view.box, 'button', 'Cancel local task', async () => {
        if (view.cancel.ariaBusy === 'true') return
        view.cancel.ariaBusy = 'true'
        try { await syncHome('homeCancel', { id: run.id }) }
        finally { view.cancel.ariaBusy = 'false' }
      })
      view.link = element($('runs'), 'button', run.name + ' · ' + run.prompt.slice(0, 40), () => openRun(view))
      localViews.set(run.id, view)
    }
    const group = state.threadBooks?.[run.project]
    view.box.hidden = !!group && !run.automation && (run.group ?? run.project) !== group.current
    updateText(view.box.firstChild, run.prompt)
    const tone = statusTone(run.status)
    if (view.label.dataset.tone !== tone) view.label.dataset.tone = tone
    updateText(view.label, run.name + ' · Local · ' + run.status)
    updateText(view.result, run.output || run.progress || '')
    if (!run.active && document.activeElement === view.cancel) $('prompt').focus({ preventScroll: true })
    view.cancel.hidden = !run.active
    showQuestion(view, run, state.questions?.[run.id])
    reviewReply(run)
  }
  filterRuns()
  renderWork()
  renderToday(state.today)
  return state
}
window.onTodayChanged?.(() => {
  if (localHome) syncHome().catch(report)
})
async function sendLocal(prompt) {
  const { item: { id }, running } = destination()
  const revisionId = passage?.prompt === prompt && !passage.sent ? passage.id : undefined
  if (revisionId && running) throw Error('Finish this task before requesting a revision.')
  if (running) return syncHome('homeSteer', { id: running.id, prompt })
  const state = await syncHome('homeStart', { id, current: id === 'home' ? undefined : localHome.threadBooks?.[id]?.current ?? id, prompt, revisionId, approval: $('approval').value, writable: !revisionId && $('write').checked, model: $('model').value.trim() })
  const run = state?.runs.findLast(r => r.project === id)
  if (/^(Start failed|Could not|Codex disconnected)/.test(run?.status)) {
    throw Error('Local task could not start. Check Codex and connect ChatGPT in Settings.')
  }
  if (revisionId && passage?.id === revisionId) { passage.sent = true; checkpoint() }
}
setInterval(() => {
  if (!$('workspace').hidden) syncHome().catch(report)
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
