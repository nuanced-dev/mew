type LocalView = LocalRun & {link: HTMLButtonElement, lastLabel?:string, busy?:boolean, done?:boolean}
type CloudView = LocalView
let posting = false,
  settings: Record<string,string> = {},
  lastRender: string | undefined
function renderConversation(state: HomeSnapshot) {
  const fingerprint = JSON.stringify([
    state.projects,
    state.selected,
    state.repository,
    state.threadBooks,
    state.runs,
    state.questions,
    state.decisions,
    state.today
  ])
  if (fingerprint === lastRender) return
  lastRender = fingerprint
  remember(destination(state).repository)
  for (const link of $('repos').children)
    link.setAttribute('aria-pressed', String((link as HTMLElement).title === state.repository))
  for (const run of state.runs) {
    let view = localViews.get(run.id)
    if (!view) {
      view = {...run, link: element($('runs'), 'button', '', () => openRun(view!))}
      localViews.set(run.id, view)
    }
    Object.assign(view, run)
    describe(view)
    reviewReply(run)
  }
  orderRuns()
  filterRuns()
  workspaceHost.refresh()
}
function describe(row: LocalView) {
  const project = row.name || row.project.replace('https://github.com/', '')
  const title = (row.prompt || row.id).replace(/\s+/g, ' ').trim()
  const route = row.project.startsWith('https://github.com/') ? 'Cloud' : 'Local'
  const subtitle = [project, route, runLabel(row)].filter(Boolean).join(' · ')
  const signature = JSON.stringify([title, subtitle, row.at, Math.floor(Date.now() / 60000)])
  if (row.lastLabel === signature) return
  row.lastLabel = signature
  row.link.replaceChildren()
  row.link.title = title
  element(row.link, 'span', title)
  if (row.at) {
    const at = new Date(row.at)
    const minutes = Math.max(0, Math.floor((Date.now() - at.getTime()) / 60000))
    const elapsed = !minutes ? 'Now' : minutes < 60 ? minutes + 'm' : minutes < 1440 ? Math.floor(minutes / 60) + 'h'
      : at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    const stamp = element(row.link, 'time', elapsed)
    stamp.dateTime = at.toISOString()
    stamp.title = at.toLocaleString()
  }
  element(row.link, 'small', subtitle)
}
async function openRun(run: LocalRun) {
  $('runWarning').textContent = ''
  if (run.project.startsWith('https://github.com/')) return choose(run.project)
  const project = localHome.projects.find(item => item.id === run.project)
  if (!project) throw Error('The local project is no longer available.')
  if (project.repository && !localHome.runs.some(item => item.active && item.project === project.id)) {
    $('runWarning').textContent = project.name + ' currently uses cloud messages. Choose the local folder in Manage project to open this thread.'
    return
  }
  const group = localHome.threadBooks?.[run.project]
  const thread = run.group || run.project
  if (group && !run.automation && group.current !== thread)
    await syncHome('homeRestoreThread', { id: run.project, current: group.current, thread })
  await selectProject('homeSelect', run.project)
  closePane()
}
function orderRuns() {
  const rows = [...cards.values(), ...localViews.values()].sort((a,b) => (b.at || 0) - (a.at || 0))
  const box = $('runs')
  for (const [index, row] of rows.entries()) {
    if (box.children[index] !== row.link) box.insertBefore(row.link,box.children[index] || null)
  }
}
function filterRuns() {
  const query = $('runSearch').value.trim().toLowerCase()
  let count = 0
  for (const row of [...cards.values(), ...localViews.values()]) {
    row.link.hidden =
      !!query &&
      ![row.prompt, row.name, row.project, row.output, row.status].join(' ').toLowerCase().includes(query)
    if (!row.link.hidden) count++
  }
  $('matches').textContent = count + (count === 1 ? ' match' : ' matches')
}
$('runSearch').oninput = () => {
  $('runWarning').textContent = ''
  filterRuns()
}
function show(run: CloudRun) {
  if (cards.has(run.id)) return cards.get(run.id)
  if (typeof run.project !== 'string' || !run.project.startsWith('https://github.com/')) return
  remember(run.project)
  const row: CloudView = { ...run, name:'', output:'', status:run.status ?? '', at: run.at || Date.now(),
    active: !terminal.test(run.status ?? ''), link: element($('runs'), 'button', '', () => openRun(row)) }
  describe(row)
  cards.set(run.id, row)
  orderRuns()
  filterRuns()
  workspaceHost.refresh()
  return row
}
async function refresh(id:string) {
  const row = cards.get(id)
  if (!row || row.busy) return
  row.busy = true
  try {
    const run = await call('get', { id })
    const lines = new Map((run.events || []).map(event => [event.seq, event.text || event.type]))
    row.progress = [...lines]
      .sort(([a], [b]) => a - b)
      .map(([, line]) => line)
      .join('\n')
    row.output =
      typeof run.result === 'string' ? run.result : run.result == null ? '' : JSON.stringify(run.result, null, 2)
    row.active = !terminal.test(run.status ?? '')
    row.status = run.status ?? ''
    row.done = !row.active
  } catch (e) {
    if (!(e instanceof Error) || e.message !== 'Session changed') {
      row.status = 'Reconnecting…'
      row.done = false
    }
  } finally {
    row.busy = false
    describe(row)
    filterRuns()
    workspaceHost.refresh()
  }
}
async function reconnect() {
  let runs
  try {
    runs = await call('list')
    $('recentError').textContent = ''
  } catch (error) {
    if (!(error instanceof Error) || error.message !== 'Session changed')
      $('recentError').textContent = 'Could not refresh cloud runs. Try Refresh again.'
    throw error
  }
  for (const run of runs.slice().reverse()) show(run)
  const queue = [...cards.keys()]
  const generation = epoch
  const worker = async () => {
    while (generation === epoch && queue.length) await refresh(queue.shift()!)
  }
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker))
}
click('refresh', reconnect)
function retry(value?: CloudRequest) {
  pending = value
  $('retry').hidden = !value
  if (value)
    $('pendingLabel').textContent =
      'Unconfirmed cloud request · ' + value.project + ' · ' + value.prompt.slice(0, 80)
}
async function start(args: CloudRequest | undefined, retrying = false) {
  if (posting || !args) throw Error('A cloud request is waiting.')
  if (pending && !retrying) throw Error('Resolve the pending cloud request first.')
  posting = true
  try {
    await workspaceHost.leave()
    if (!retrying && destination().repository !== args.project)
      throw Error('The destination changed. Check your project before sending.')
    const { id } = await call('start', args)
    retry()
    show({ project: args.project, prompt: args.prompt, id, at: Date.now() })
    if (retrying) await workspaceHost.confirmed(args)
    refresh(id)
    $('notice').textContent = ''
  } catch (e) {
    if (!(e instanceof Error) || e.message !== 'Session changed') retry((await call('state')).pending)
    throw e
  } finally {
    posting = false
  }
}
click('again', () => start(pending, true))
click('forget', async () => retry((await call('discard')).pending))

const localFailure = 'Check the local connection in Settings. Cloud projects remain available.'
async function local(action:string): Promise<void> {
  const previouslyActive = active
  try {
    const state = await call(action) as ProviderState
    displayLocal(state)
    workspaceHost.setProvider(state)
    if (state.accountLabel && $('notice').textContent === localFailure) $('notice').textContent = ''
    if (previouslyActive && !state.active && action !== 'localCheck') return local('localCheck')
  } catch (e) {
    workspaceHost.setProvider(null)
    if (!(e instanceof Error) || e.message !== 'Session changed') {
      onConnection(null)
      usage = undefined
      renderUsage()
    }
    if (!(e instanceof Error) || e.message !== 'Session changed')
      throw Error(localFailure)
  }
}

function applyPreferences(value: Record<string,string>) {
  settings = value
  selectModel('model', settings.model)
  $('textSize').value = settings.size || 'Default'
  document.body.dataset.size = $('textSize').value
  workspaceHost.refresh()
}
async function setPreference(key:string, value:string) {
  try {
    const model = key === 'model' && modelList.find(m => m.id === value)
    applyPreferences(await call('preference', { key, value,
      ...(model && { supportsFast: model.supportsFast, supportsUltrafast: model.supportsUltrafast }) }))
  } catch (error) {
    applyPreferences(settings)
    throw error
  }
}
$('model').onchange = () => setPreference('model', $('model').value.trim()).catch(report)

$('textSize').onchange = () => setPreference('size', $('textSize').value).catch(report)

async function enter(existing?: Connection) {
  $('tryAgain').hidden = $('sign').hidden = true
  $('account').textContent = 'Checking…'
  $('hint').textContent = 'Opening Mew…'
  try {
    const state = existing ?? (await call('state'))
    if (!state.connected) {
      // Electron clears the partition on sign-out, but tab storage can survive a reload.
      sessionStorage.clear()
      $('account').textContent = 'Signed out'
      $('hint').textContent = 'You’ll approve this Mac in your browser.'
      $('sign').hidden = false
      return
    }
    $('connectStep').hidden = true
    $('account').textContent = 'Signed in'
    $('hint').textContent = 'Opening Home…'
    applyPreferences(await call('preferences'))
    window.restoreShared?.(settings.sharedProject)
    await syncHome()
    for (const run of state.history) show(run)
    await workspaceHost.mount()
    retry(state.pending)
    $('welcome').hidden = true
    $('workspace').hidden = false
    reconnect().catch(report)
    local('localCheck').catch(report)
  } catch (e) {
    const signedOut = e instanceof Error && e.message === pendingCleanup
    $('account').textContent = signedOut ? 'Signed out' : 'Unavailable'
    $('hint').textContent = signedOut
      ? pendingCleanup : 'Could not open Home. Check secure storage and try again.'
    $('tryAgain').hidden = false
  }
}
click('tryAgain', enter)

window.addEventListener('DOMContentLoaded', () => enter())
