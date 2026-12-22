let localHome: HomeSnapshot, revision = 0, projectList: string | undefined, mutations = 0
const localViews = new Map<string, LocalView>()
async function selectProject(action: string, id?: string) {
  $('write').checked = false
  await syncHome(action, { id })
}
function destination(state = localHome) {
  if (!state) return {item: undefined}
  if (state.repository) return { repository: state.repository }
  const item = state.projects.find(p => p.id === state.selected)
  if (!item) throw Error('Invalid project selection')
  const running = state.runs.find(r => r.active && r.project === item.id)
  return { item, running, repository: running ? undefined : item.repository }
}
function executionSettings(row: HTMLElement, item: Project, state: HomeSnapshot) {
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
  function save(repository: string) {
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
function threadControls(row: HTMLElement, item: Project, state: HomeSnapshot) {
  const group = state.threadBooks?.[item.id] || { current: item.id, entries: [{ id: item.id, name: 'Original thread' }] }
  const active = group.entries.find(t => t.id === group.current)!
  const details = element(row, 'details', '')
  element(details, 'summary', 'Thread · ' + active.name)
  if (state.runs.some(r => r.active && r.project === item.id)) {
    element(details, 'small', 'Finish the active task to change threads.')
    return
  }
  function change(action: string, extra = {}) {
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
async function syncHome(action = 'homeState', args?: object) {
  if (action === 'homeState' && mutations) return
  if (['homeSelect','homeRepository','homeExecution','homeAdd','homeTree','homeRestoreThread','homeNewThread','homeRemove'].includes(action))
    await workspaceHost.beforeDestination?.()
  const current = ++revision
  if (action !== 'homeState') mutations++
  let state
  try { state = await call(action, args) as HomeSnapshot }
  finally { if (action !== 'homeState') mutations-- }
  if (current < revision || !state?.projects) return state
  if (!localHome) {
    workspaceHost.populateModels?.(state)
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
  const signature = JSON.stringify([state.projects, state.selected, state.repository, state.threadBooks, state.runs.map(r => [r.project, r.group, r.id, r.active, r.status])])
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
        if (!workspaceHost.prepareProject) threadControls(row, item, state)
        if (!item.source) element(row, 'button', 'New worktree', () => selectProject('homeTree', item.id))
        element(row, 'button', item.source ? 'Remove clean worktree' : 'Forget folder',
          () => selectProject('homeRemove', item.id))
      }
      workspaceHost.prepareProject?.(row, button, item, state)
    }
  }
  renderConversation(state)
  return state
}
window.onTodayChanged?.(() => {
  if (localHome) syncHome().catch(report)
})
async function sendLocal(prompt: string, selection?: {selectedModel?:string,selectedReasoningEffort?:string,selectedServiceTier?:string}, inputs:import('../home-types').Inputs = {}) {
  const { item, running } = destination()
  if (!item) throw Error('Select a local project')
  const { id } = item
  const revisionId = passage?.prompt === prompt && !passage.sent ? passage.id : undefined
  if (revisionId && running) throw Error('Finish this task before requesting a revision.')
  if (running) return syncHome('homeSteer', { ...inputs, id: running.id, prompt })
  const state = await syncHome('homeStart', { ...inputs, id, current: id === 'home' ? undefined : localHome.threadBooks?.[id]?.current ?? id, prompt, revisionId, approval: $('approval').value, writable: !revisionId && $('write').checked, model: selection?.selectedModel || $('model').value.trim(),
    serviceTier: selection?.selectedServiceTier, effort: selection?.selectedReasoningEffort })
  const run = state?.runs.findLast(r => r.project === id)
  if (run?.status.startsWith('Could not confirm speed')) throw Error(run.status)
  if (/^(Start failed|Could not|Codex disconnected)/.test(run?.status ?? '')) {
    throw Error('Local task could not start. Check Codex and connect ChatGPT in Settings.')
  }
  if (revisionId && passage?.id === revisionId) { passage.sent = true; checkpoint() }
}
setInterval(() => {
  if (!$('workspace').hidden) syncHome().catch(report)
}, 1800)

let editing: string | undefined, jobSignature: string | undefined
const days = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(day => {
  const label = element($('days'), 'label', day)
  const box = element(label, 'input', '')
  box.type = 'checkbox'
  return box
})
$('frequency').onchange = () => {
  for (const kind of ['interval', 'daily']) $(kind).hidden = $('frequency').value !== kind
}
function editJob(job: Partial<JobView> = {}) {
  editing = job.id
  $('jobEditor').hidden = false
  $('jobProject').replaceChildren()
  for (const project of localHome.projects.filter(p => p.path && !p.source)) {
    const option = element($('jobProject'), 'option', project.name)
    option.value = project.id
    option.selected = project.id === (job.project || localHome.selected)
  }
  $('jobName').value = job.name || ''
  $('jobName').focus()
  $('jobModel').value = job.model ?? $('childModel').value
  $('jobPrompt').value = job.prompt || ''
  $('frequency').value = job.schedule?.kind || 'manual'
  $('frequency').dispatchEvent(new Event('change'))
  $('minutes').value = String(job.schedule?.everyMinutes || 60)
  $('time').value = job.schedule?.time || '09:00'
  days.forEach((box, i) => { box.checked = (job.schedule?.days || [1,2,3,4,5]).includes(i) })
}
click('newJob', () => editJob())
click('dismissJob', () => { $('jobEditor').hidden = true; $('newJob').focus() })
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
  $('newJob').focus()
})
function renderJobs(jobs: JobView[]) {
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
    const change = (action: string, patch?: object) => syncHome('homeAutomation', { action, id: job.id, ...patch })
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
        element(row, 'button', 'Open run', () => openRun(localViews.get(run.runId!)!))
      if (run.summary) element(row, 'p', run.outcome!.replaceAll('_', ' ') + ' · ' + run.summary)
    }
  }
}
