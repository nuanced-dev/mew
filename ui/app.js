const $ = id => document.getElementById(id)
const mode = $('mode')
const terminal = /^(completed|complete|succeeded|success|failed|error|cancelled|canceled|done|expired|timed_out)$/i
let epoch = 0
let pending, project = '', localCard, active = false
const cards = new Map()
const repos = new Set()

async function call(action, args) {
  const generation = epoch
  const { value, error, status } = await window.mew(action, args)
  if (generation !== epoch) throw Error('Session changed')
  if (error) throw Error(status === 401 ? 'Session expired. Sign out and reconnect.' :
    'Could not finish ' + action + (status ? ' (HTTP ' + status + ')' : '') + '. Check connection and secure storage.')
  return value
}
function report(e) {
  if (e.message !== 'Session changed') ($('workspace').hidden ? $('hint') : $('notice')).textContent = e.message
}
function click(id, fn) {
  $(id).onclick = async () => {
    $(id).disabled = true
    try { await fn() } catch (e) { report(e) }
    finally { $(id).disabled = false }
  }
}
function element(parent, tag, text, handler) {
  const item = document.createElement(tag)
  item.textContent = text
  if (handler) item.onclick = () => Promise.resolve(handler()).catch(report)
  parent.append(item)
  return item
}
const aside = document.querySelector('aside')
function pane(name) {
  aside.classList.remove('expanded')
  aside.hidden = !name
  $('title').textContent = name
  for (const item of aside.querySelectorAll('section')) item.hidden = item.id !== name
  if (name === 'Recent') reconnect().catch(report)
}
for (const button of document.querySelectorAll('[data-pane]')) button.onclick = () => pane(button.dataset.pane)
click('close', () => pane(''))
document.onkeydown = e => {
  if (e.key === 'Escape') pane('')
  if ($('workspace').hidden || !(e.metaKey || e.ctrlKey)) return
  if (e.key === ',') pane('Settings')
  if (e.shiftKey && e.key.toLowerCase() === 'y') pane('Recent')
  if (e.key === 'Enter') $('composer').requestSubmit()
}

function remember(url) {
  if (!url || repos.has(url)) return
  repos.add(url)
  element($('repos'), 'button', url.replace('https://github.com/', ''), () => choose(url))
}
function choose(url) {
  remember(url)
  project = url
  mode.value = 'Cloud'
  $('project').textContent = url.replace('https://github.com/', '')
  pane('')
  $('notice').textContent = ''
}
click('add', () => {
  const url = $('url').value.trim().replace(/\/$/, '')
  if (!/^https:\/\/github\.com\/[\w-]+\/[\w.-]+$/.test(url)) throw Error('Enter a public GitHub repository URL.')
  choose(url)
})
function card(prompt) {
  $('empty').hidden = true
  const box = element($('messages'), 'div', '')
  const question = element(box, 'div', prompt)
  question.className = 'question'
  question.hidden = !prompt
  const label = element(box, 'small', '')
  const details = element(box, 'details', '')
  details.open = true
  element(details, 'summary', 'Progress')
  const events = element(details, 'div', '')
  const result = element(box, 'div', '')
  return { box, label, details, events, result }
}
function show(run) {
  if (cards.has(run.id)) return cards.get(run.id)
  remember(run.project)
  const view = card(run.prompt)
  view.label.textContent = run.project + ' · Connecting'
  view.cancel = element(view.box, 'button', 'Cancel run', async () => {
    view.cancel.disabled = true
    try {
      await call('cancel', { id: run.id })
      view.label.textContent = 'Cancellation requested'
    } finally { view.cancel.disabled = false }
    await refresh(run.id)
  })
  element($('runs'), 'button', run.project + ' · ' + run.id, () => {
    view.box.scrollIntoView()
    return refresh(run.id)
  })
  view.project = run.project
  cards.set(run.id, view)
  return view
}
async function refresh(id) {
  const view = cards.get(id)
  if (view.busy) return
  view.busy = true
  try {
    const run = await call('get', { id })
    const done = terminal.test(run.status)
    const lines = new Map()
    for (const event of run.events ?? []) lines.set(event.seq, event.text || event.type)
    view.events.textContent = [...lines].sort(([a], [b]) => a - b).map(([, text]) => text).join('\n')
    view.details.hidden = !lines.size
    if (done && !view.done && run.result) view.details.open = false
    view.result.textContent = typeof run.result === 'string' ? run.result : JSON.stringify(run.result ?? '', null, 2).replace(/^""$/, '')
    view.label.textContent = view.project + ' · ' + run.status
    view.cancel.hidden = view.done = done
  } catch (e) {
    view.label.textContent = view.project + ' · Reconnecting… ' + e.message
  } finally { view.busy = false }
}
async function reconnect() {
  const runs = await call('list')
  for (const run of runs.slice().reverse()) show(run)
  await Promise.all([...cards.keys()].map(refresh))
  $('notice').textContent = ''
}
click('refresh', reconnect)
function retry(value) {
  pending = value
  $('retry').hidden = !value
  if (value) {
    choose(value.project)
    $('prompt').value = value.prompt
  }
}
async function start(args) {
  if ($('send').disabled) return
  $('send').disabled = true
  try {
    if (mode.value === 'Local' && !args.project) {
      lastReply = undefined
      const state = await call('localStart', { prompt: args.prompt, model: $('model').value.trim(), writable: $('write').checked })
      localCard = card(args.prompt)
      displayLocal(state)
    } else {
      const { id } = await call('start', args)
      retry()
      show({ ...args, id })
      refresh(id)
    }
    $('prompt').value = $('notice').textContent = ''
    $('feed').scrollTop = $('feed').scrollHeight
  } catch (e) {
    retry((await call('state')).pending)
    throw e
  } finally { $('send').disabled = false }
}
click('again', () => start(pending))
click('forget', async () => retry((await call('discard')).pending))
$('composer').addEventListener('click', event => {
  if (!event.target.closest('textarea, button, select')) $('prompt').focus()
})
$('composer').onsubmit = e => {
  e.preventDefault()
  const prompt = $('prompt').value.trim()
  if (!prompt) return
  if (mode.value === 'Cloud' && !project) return pane('Projects')
  if (mode.value === 'Local' && active) {
    if (!localCard) return report(Error('Finish connecting first.'))
    call('localSteer', { prompt }).then(() => {
      element(localCard.box, 'div', prompt).className = 'question'
      $('prompt').value = ''
    }).catch(report)
    return
  }
  start({ prompt, project: mode.value === 'Cloud' ? project : '' }).catch(report)
}

let lastReply, usage
function renderUsage() {
  const lines = []
  for (const limit of usage?.limits ?? []) {
    lines.push(limit.limitName || limit.normalModelSlug || limit.limitId || 'Account')
    for (const value of [limit.primary, limit.secondary]) {
      if (!value) continue
      const resetsAt = value.resetsAt == null ? undefined : value.resetsAt * 1000
      const stale = outdated({ observedAt: usage.observed, resetsAt }, Date.now())
      lines.push(usageWindowLabel(value, 'Window') + ' · ' + (stale ? 'Refresh usage' :
        remaining(value) + ' left' + (resetsAt ? ' until ' + new Date(resetsAt).toLocaleString() : '')))
    }
    if (!limit.primary && !limit.secondary) lines.push('No window data')
  }
  $('usage').textContent = lines.join('\n') || 'Usage unavailable'
}
setInterval(renderUsage, 15000)
click('cancelLogin', () => local('localCancel'))
function displayLocal(state) {
  usage = state.usage
  renderUsage()
  $('send').textContent = state.steering && mode.value === 'Local' ? 'Steer' : 'Send ↑'
  active = state.active
  $('connection').textContent = state.status
  if (mode.value === 'Local') $('project').textContent = state.project
  for (const id of ['login', 'check', 'folder']) $(id).disabled = active
  if (localCard) {
    localCard.label.textContent = state.project + ' · Local · ' + state.status
    localCard.result.textContent = state.output || state.progress
    if (!active && state.status === 'completed') lastReply = state.output
    localCard.cancel ??= element(localCard.box, 'button', 'Cancel local task', () => local('localCancel'))
    localCard.cancel.hidden = !active
    if (!active) localCard = undefined
  }
}
async function local(action) { displayLocal(await call(action)) }
mode.onchange = () => {
  $('send').textContent = 'Send ↑'
  if (mode.value === 'Local') local('localState').catch(report)
  else $('project').textContent = project.replace('https://github.com/', '') || 'Choose project'
}
click('folder', async () => { mode.value = 'Local'; await local('localFolder'); pane('') })
for (const action of ['Login', 'Check']) $(action.toLowerCase()).onclick = () => local('local' + action).catch(report)
$('model').value = localStorage.model || ''
$('model').onchange = () => { localStorage.model = $('model').value }

function enter(state) {
  if (!state.connected) return
  $('welcome').hidden = true
  $('workspace').hidden = false
  for (const run of state.history) show(run)
  if (state.history.length) choose(state.history.at(-1).project)
  retry(state.pending)
  reconnect().catch(report)
}
click('out', async () => {
  epoch++
  await call('logout')
  location.reload()
})
let polling
click('sign', async () => {
  clearTimeout(polling)
  const { code } = await call('pair')
  $('account').textContent = code
  $('hint').textContent = 'Confirm this code in your browser. Waiting for approval…'
  $('sign').textContent = 'Restart sign-in'
  const attempt = ++epoch
  async function poll() {
    if (attempt !== epoch) return
    try {
      const state = await call('poll')
      if (state.connected) return enter(state)
      polling = setTimeout(poll, 2000)
    } catch (e) { report(e) }
  }
  polling = setTimeout(poll, 1500)
})
setInterval(() => {
  if (active) local('localState').catch(report)
  for (const [id, view] of cards) if (!view.done) refresh(id)
}, 2500)
call('state').then(enter).catch(report)
