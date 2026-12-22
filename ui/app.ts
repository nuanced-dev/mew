function $<K extends keyof ControlTag>(id: K): HTMLElementTagNameMap[ControlTag[K]]
function $(id: string): HTMLElement
function $(id: string) { return document.getElementById(id)! }
const terminal = /^(completed|complete|succeeded|success|failed|error|cancelled|canceled|done|expired|timed_out)$/i
let epoch = 0
let signingOut = false
const pendingCleanup = 'Mew couldn’t finish removing local data. Check that Mew can write to this Mac, then try again.'
let pending: CloudRequest | undefined, draftRepository: string | undefined, writingDraft = false, active = false
const cards = new Map<string, CloudView>()
const repos = new Set<string>()

function call<K extends keyof Responses>(action: K, args?: object): Promise<Responses[K]>
function call(action: string, args?: object): Promise<unknown>
async function call(action: string, args?: object) {
  const generation = epoch
  if (signingOut && action !== 'logout') throw Error('Session changed')
  const reply = await window.mew(action, args).catch(error => {
    if (action === 'pair' || action === 'poll') throw Error('Couldn’t complete sign-in. Try signing in again.')
    throw error
  })
  const { value, error, status } = reply
  if (generation !== epoch) throw Error('Session changed')
  if ('signOutPending' in reply && reply.signOutPending) throw Error(pendingCleanup)
  if (error && (action === 'pair' || action === 'poll'))
    throw Error(status === 429 ? 'Too many sign-in attempts. Wait a moment and try again.' :
      'Could not complete sign-in. Check your connection and try signing in again.')
  if (error) throw Error(status === 401 ? 'Session expired. Sign out and reconnect.' :
    'Could not finish ' + action + (status ? ' (HTTP ' + status + ')' : '') + '. Check connection and secure storage.')
  if (action === 'homeSkills') {
    if (!Array.isArray(value) || value.some(skill => !skill || typeof skill.name !== 'string' ||
        typeof skill.path !== 'string' || typeof skill.description !== 'string' ||
        typeof skill.cwd !== 'string' || skill.enabled !== true)) throw Error('Invalid skill catalog')
    return value
  }
  if (action.startsWith('home') && (!value || typeof value !== 'object' || !('projects' in value) ||
      !Array.isArray(value.projects) || !('runs' in value) || !Array.isArray(value.runs))) throw Error('Invalid Home state')
  if (action === 'list' && !Array.isArray(value)) throw Error('Invalid run list')
  if (action === 'pair' && (!value || typeof value !== 'object' || !('code' in value) || typeof value.code !== 'string' || !value.code.trim()))
    throw Error('No device code received. Try signing in again.')
  return value
}
function report(error: unknown) {
  const e = error instanceof Error ? error : Error(String(error))
  if (e.message === 'Session changed') return
  const target = $('workspace').hidden ? $('hint') : $('notice')
  target.dataset.tone = 'error'
  target.textContent = e.message
}
function click(id: string, fn: () => unknown) {
  $(id).onclick = async () => {
    ;($(id) as HTMLButtonElement).disabled = true
    try { await fn() } catch (e) { report(e) }
    finally { ($(id) as HTMLButtonElement).disabled = id === 'save' && !!(file?.conflict || file?.detached) }
  }
}
function element<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text: string, handler?: () => unknown) {
  const item = document.createElement(tag)
  item.textContent = text
  if (handler) item.onclick = async () => {
    try { await handler() } catch (error) { report(error) }
  }
  parent.append(item)
  return item
}
const aside = document.querySelector('aside')!
function pane(name: string) {
  aside.classList.remove('expanded')
  aside.hidden = !name
  for (const tab of document.querySelectorAll<HTMLElement>('nav [data-pane]')) tab.setAttribute('aria-pressed', String(tab.dataset.pane === name))
  $('title').textContent = name === 'Writing' && workspaceHost.fileUpdated ? 'Documents' : name
  for (const item of aside.querySelectorAll<HTMLElement>(':scope > section')) item.hidden = item.id !== name
  workspaceHost.panelChanged?.(name)
  workspaceHost.updateFileTools?.()
  if (name === 'Recent') reconnect().catch(report)
}
for (const button of document.querySelectorAll<HTMLElement>('[data-pane]')) button.onclick = () => pane(button.dataset.pane!)
function closePane() {
  pane('')
  workspaceHost.focus()
}
$('close').onclick = closePane
document.onkeydown = e => {
  if (e.defaultPrevented || e.isComposing) return
  if (e.key === 'Escape' && !aside.hidden && !document.querySelector('dialog[open], [aria-modal=true], [role=menu], [role=dialog]:not([hidden])')) {
    e.preventDefault()
    return closePane()
  }
  if ($('workspace').hidden || !(e.metaKey || e.ctrlKey)) return
  if (e.key === ',') { e.preventDefault(); pane('Settings'); $('close').focus() }
  if (e.shiftKey && e.key.toLowerCase() === 'y') { e.preventDefault(); pane('Recent'); $('runSearch').focus() }
  workspaceHost.keydown(e)
}

function remember(url?: string) {
  if (!url || repos.has(url)) return
  repos.add(url)
  element($('repos'), 'button', url.replace('https://github.com/', ''), () => choose(url)).title = url
}
async function choose(url: string) {
  await syncHome('homeRepository', { repository: url })
  $('write').checked = false
  pane('')
  workspaceHost.focus()
}
click('add', async () => {
  const url = $('url').value.trim().replace(/\/$/, '')
  if (!/^https:\/\/github\.com\/[\w-]+\/[\w.-]+$/.test(url)) throw Error('Enter a public GitHub repository URL.')
  await choose(url)
  const add = $('addProject')
  if (add && destination().repository === url) {
    add.open = false
    $('url').value = ''
  }
})
function statusTone(status: string) {
  if (/failed|error|expired|timed_out|disconnected/i.test(status)) return 'error'
  if (/cancel|interrupt|reconnecting/i.test(status)) return 'warn'
  if (/^(completed|complete|succeeded|success|done|connected)$/i.test(status)) return 'success'
  return ''
}
let usage: ProviderState['usage']
function renderUsage() {
  const lines = []
  if (usage?.allowed === false) lines.push('Provider reports access is limited.')
  for (const limit of usage?.limits ?? []) {
    lines.push(limit.limitName || limit.normalModelSlug || limit.limitId || 'Account')
    for (const value of [limit.primary, limit.secondary]) {
      if (!value) continue
      const resetsAt = value.resetsAt == null ? undefined : value.resetsAt * 1000
      const stale = outdated({ observedAt: usage!.observed, resetsAt }, Date.now())
      lines.push(usageWindowLabel(value, 'Window') + ' · ' + (stale ? 'Refresh usage' :
        remaining(value) + ' left' + (resetsAt ? ' until ' + new Date(resetsAt).toLocaleString() : '')))
    }
    if (limit.credits && !outdated({ observedAt: usage!.observed }, Date.now())) {
      if (limit.credits.unlimited) lines.push('Unlimited credits')
      else if (limit.credits.balance != null) lines.push('Metered balance · ' + limit.credits.balance)
    }
    if (!limit.primary && !limit.secondary) lines.push('No window data')
  }
  if (workspaceHost.showUsage) workspaceHost.showUsage(lines)
  else $('usage').textContent = lines.join('\n') || 'Usage unavailable'
}
setInterval(renderUsage, 15000)
click('cancelLogin', () => local('localCancel'))
function displayLocal(state: ProviderState) {
  usage = state.usage
  renderUsage()
  active = state.active
  $('connection').dataset.tone = statusTone(state.status)
  $('connection').textContent = [state.accountLabel, state.status].filter(Boolean).join(' · ')
  $('cancelLogin').hidden = !active
  if (!$('welcome').hidden) {
    $('hint').textContent = state.status
    $('connectNow').textContent = active ? 'Cancel' : 'Connect ChatGPT'
  }
  $('catalog').replaceChildren()
  for (const model of state.models ?? []) {
    const option = element($('catalog'), 'option', model.name)
    option.value = model.id
  }
  for (const id of ['login', 'check']) ($(id) as HTMLButtonElement).disabled = active
  workspaceHost.onConnection?.(state)
}
click('folder', async () => { await selectProject('homeAdd'); pane(''); workspaceHost.focus() })
for (const action of ['Login', 'Check']) $(action.toLowerCase()).onclick = () => local('local' + action).catch(report)
click('refreshUsage', () => local('localCheck'))
for (const id of ['childModel', 'approval', 'automationModel']) $(id).onchange = () => syncHome('homePreferences',
  { automationModel: $('automationModel').value.trim(), model: $('childModel').value.trim(), approval: $('approval').value }).catch(report)
click('connectNow', () => local(active ? 'localCancel' : 'localLogin'))
click('ready', async () => enter(await call('state')))
click('out', async () => {
  if (signingOut) return
  const button = $('out')
  const status = $('signOutStatus')
  if (switching) {
    status.textContent = 'Wait for the current file operation to finish, then try again.'
    return
  }
  if (!confirm('Signing out removes all local drafts, reviews, history, automations and pending requests. Save your files and check outstanding work first. Your ChatGPT connection is separate. Sign out?')) return
  // This confirmation discards drafts. Do not require a failed save to succeed
  // before the user can remove their account from this Mac.
  signingOut = true
  epoch++
  clearTimeout(polling)
  status.textContent = ''
  button.setAttribute('aria-busy', 'true')
  try {
    await call('logout')
  } catch {
    signingOut = false
    status.textContent = 'Couldn’t sign out. Check that Mew can write to this Mac and try again.'
    button.removeAttribute('aria-busy')
    status.scrollIntoView({ block: 'nearest' })
  }
})
let polling: number | undefined
function clearPairing() {
  clearTimeout(polling)
  polling = undefined
  $('pairing').hidden = true
  $('deviceCode').textContent = ''
  $('sign').classList.add('primary')
  $('sign').textContent = 'Sign in to Nuanced'
  $('hint').dataset.tone = ''
  $('hint').textContent = ''
}

function signedIn() {
  ++epoch
  clearPairing()
  $('account').dataset.tone = 'success'
  $('account').textContent = 'Signed in'
  $('sign').hidden = true
  $('connectStep').hidden = false
  $('hint').textContent = 'Connect ChatGPT for local tasks or set it up later in Settings.'
}

click('sign', async () => {
  // Invalidate an outstanding poll before requesting a replacement code.
  const attempt = ++epoch
  clearPairing()
  $('account').textContent = 'Getting code…'
  try {
    const { code } = await call('pair')
    if (attempt !== epoch) return
    $('deviceCode').textContent = code
    $('pairing').hidden = false
    $('account').textContent = 'Waiting for approval'
    $('sign').classList.remove('primary')
    $('sign').textContent = 'Restart sign-in'
    $('copyCode').focus()
    // A restarted code can be approved in the browser tab that is already open.
    polling = setTimeout(() => pollPairing(attempt), 1500)
  } catch (error) {
    if (attempt !== epoch) return
    $('account').textContent = 'Signed out'
    // Approval may have committed in the host just before restart arrived.
    const state = await call('state').catch(() => undefined)
    if (attempt !== epoch) return
    if (state?.connected === true) return signedIn()
    report(error)
  }
})

$('copyCode').onclick = async () => {
  const code = $('deviceCode').textContent
  if (!code || $('pairing').hidden) return
  const attempt = epoch
  $('hint').dataset.tone = ''
  try {
    await navigator.clipboard.writeText(code)
    if (attempt === epoch) $('hint').textContent = 'Code copied.'
  } catch {
    if (attempt !== epoch) return
    window.getSelection()?.selectAllChildren($('deviceCode'))
    $('hint').textContent = 'Press ⌘C to copy the selected code.'
  }
}

click('openPairing', async () => {
  if ($('pairing').hidden) return
  const attempt = epoch
  try {
    await call('openPairing')
  } catch {
    if (attempt === epoch) report(Error('Couldn’t open your browser. Try opening it again.'))
    return
  }
  if (attempt !== epoch) return
  $('hint').dataset.tone = ''
  $('hint').textContent = 'Browser opened. You can return here to copy the code.'
})

async function pollPairing(attempt: number) {
  if (attempt !== epoch) return
  try {
    const state = await call('poll')
    if (attempt !== epoch) return
    if (state.connected === true) return signedIn()
    if (state.connected !== false) throw Error('Couldn’t check approval. Try signing in again.')
    polling = setTimeout(() => pollPairing(attempt), 2000)
  } catch (error) {
    if (attempt !== epoch) return
    ++epoch
    clearPairing()
    $('account').textContent = 'Signed out'
    report(error)
  }
}
setInterval(() => {
  if (active) local('localState').catch(report)
  for (const [id, view] of cards) if (!view.done) refresh(id)
}, 2500)
