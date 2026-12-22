// Standalone controls are only packaged with the standalone renderer.
interface CardView {
  box: HTMLElement
  label: HTMLElement
  details: HTMLDetailsElement
  events: HTMLElement
  result: HTMLElement
  cancel?: HTMLButtonElement
  link?: HTMLButtonElement
  description?: string
  project?: string
  status?: string
  busy?: boolean
  done?: boolean
  ask?: HTMLElement
  token?: string
}
type LocalView = CardView
type CloudView = CardView
const workspaceHost: Host = {
  focus() { $('prompt').focus({ preventScroll: true }) },
  keydown(event) {
    if (event.key === 'Enter' && event.target === $('prompt')) {
      event.preventDefault()
      $('composer').requestSubmit()
    }
  },
  passage(message) {
    if ($('prompt').value) throw Error('Send or clear your draft before discussing a passage.')
    $('prompt').value = message
    draftRepository = ''
    if (destination().repository) return selectProject('homeSelect', 'home').then(() => this.focus())
    this.focus()
  },
  editor() {
    const input = $('draft') as HTMLTextAreaElement & Editor
    input.open = file => {
      input.value = file.draft ?? file.original
      input.disabled = false
      $('filename').textContent = file.name
    }
    input.replace = (from, to, insert) => {
      input.setSelectionRange(from, to)
      if (!document.execCommand(insert ? 'insertText' : 'delete', false, insert)) {
        input.setRangeText(insert, from, to, 'end')
        input.dispatchEvent(new Event('input'))
      }
    }
    input.history = command => document.execCommand(command)
    return input
  }
}
click('expand', () => aside.classList.toggle('expanded'))
function renderConversation(state: HomeSnapshot) {
  const { item, running, repository } = destination()
  $('project').textContent = repository ? 'GitHub · ' + repository.replace('https://github.com/', '') : item!.name
  $('send').textContent = running ? 'Steer' : 'Send ↑'
  for (const run of state.runs) {
    let view = localViews.get(run.id)
    if (!view) {
      view = card(run.prompt, run.at)
      view.details.hidden = true
      view.cancel = element(view.box, 'button', 'Cancel local task', async () => {
        if (view!.cancel!.ariaBusy === 'true') return
        view!.cancel!.ariaBusy = 'true'
        try { await syncHome('homeCancel', { id: run.id }) }
        finally { view!.cancel!.ariaBusy = 'false' }
      })
      view.link = element($('runs'), 'button', run.name + ' · ' + run.prompt.slice(0, 40), () => openRun(view!))
      localViews.set(run.id, view)
    }
    const group = state.threadBooks?.[run.project]
    view.box.hidden = !!group && !run.automation && (run.group ?? run.project) !== group.current
    updateText(view.box.firstChild!, run.prompt)
    updateText(view.result, run.output || run.progress || '')
    describeRun(view, run.name + ' · Local', run.status)
    if (!run.active && document.activeElement === view.cancel) $('prompt').focus({ preventScroll: true })
    view!.cancel!.hidden = !run.active
    showQuestion(view, run, state.questions?.[run.id])
    reviewReply(run)
  }
  filterRuns()
  renderWork()
  renderToday(state.today)
}
async function local(action: string) { displayLocal(await call(action) as ProviderState) }
$('model').value = localStorage.model || ''
$('model').onchange = () => { localStorage.model = $('model').value }

$('textSize').value = localStorage.size || 'Default'
$('textSize').onchange = () => {
  document.body.dataset.size = localStorage.size = $('textSize').value
}
$('textSize').dispatchEvent(new Event('change'))
function enter(state: Connection) {
  if (!state.connected) {
    $('account').textContent = 'Signed out'
    $('hint').textContent = 'Continue in your browser to approve this device.'
    $('sign').hidden = false
    return
  }
  $('welcome').hidden = true
  $('workspace').hidden = false
  for (const run of state.history) show(run)
  syncHome().catch(report)
  retry(state.pending)
  reconnect().catch(report)
}
async function restoreAccount() {
  $('tryAgain').hidden = true
  $('account').textContent = 'Checking…'
  $('hint').dataset.tone = ''
  $('hint').textContent = 'Opening Mew…'
  try { enter(await call('state')) }
  catch (error) {
    $('account').textContent = error instanceof Error && error.message === pendingCleanup ? 'Signed out' : 'Unavailable'
    $('tryAgain').hidden = false
    report(error)
  }
}
click('tryAgain', restoreAccount)
window.addEventListener('DOMContentLoaded', restoreAccount)

// Preserve the reader's selection across polls and append-only output.
function updateText(node: Node, value: string) {
  const text = node.firstChild
  if (text instanceof Text && !text.nextSibling && value.startsWith(text.data)) {
    if (value.length > text.length) text.appendData(value.slice(text.length))
  } else if (text || value) node.textContent = value
}
function card(prompt: string, at: number): CardView {
  $('empty').hidden = true
  const box = element($('messages'), 'div', '')
  box.dataset.at = String(at || 0)
  const later = Array.from($('messages').children).find(item => Number((item as HTMLElement).dataset.at) > Number(box.dataset.at))
  if (later) later.before(box)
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
function describeRun(view: CardView, project: string, status: string) {
  const tone = statusTone(status)
  view.description = project + ' · ' + status
  if (view.label.dataset.tone !== tone) view.label.dataset.tone = tone
  let text = view.description
  if (tone === 'success' && terminal.test(status)) {
    const hasReply = view.result.textContent.trim() || view.events.textContent.trim()
    text = hasReply ? '' : 'No reply returned.'
  }
  const hidden = !text
  if (view.label.hidden !== hidden) view.label.hidden = hidden
  updateText(view.label, text)
}
function openRun(view: CardView) {
  pane('')
  view.box.scrollIntoView({ block: 'start' })
  view.box.tabIndex = -1
  view.box.focus({ preventScroll: true })
}
function filterRuns() {
  const query = $('runSearch').value.trim().toLowerCase()
  let count = 0
  for (const view of [...localViews.values(), ...cards.values()]) {
    view.link!.hidden = view.box.hidden || !!query && ![view.link!.textContent, view.box.firstChild!.textContent,
      view.description, view.result.textContent].join(' ').toLowerCase().includes(query)
    if (!view.link!.hidden) count++
  }
  $('matches').textContent = count + (count === 1 ? ' match' : ' matches')
}
$('runSearch').oninput = filterRuns
function show(run: CloudRun) {
  if (cards.has(run.id)) return cards.get(run.id)
  remember(run.project)
  const view = card(run.prompt, run.at)
  const project = run.project + ' · Cloud'
  describeRun(view, project, 'Connecting')
  view.cancel = element(view.box, 'button', 'Cancel run', async () => {
    view!.cancel!.disabled = true
    try {
      await call('cancel', { id: run.id })
      describeRun(view, project, 'Cancellation requested')
    } finally { view!.cancel!.disabled = false }
    await refresh(run.id)
  })
  view.link = element($('runs'), 'button', run.project + ' · ' + run.id, () => {
    openRun(view)
    return refresh(run.id)
  })
  view.project = run.project
  cards.set(run.id, view)
  filterRuns()
  view.status = run.status
  view!.cancel!.hidden = view.done = terminal.test(run.status ?? '')
  renderWork()
  return view
}
async function refresh(id: string) {
  const view = cards.get(id)
  if (!view || view.busy) return
  view.busy = true
  try {
    const run = await call('get', { id })
    const done = terminal.test(run.status ?? '')
    const lines = new Map()
    for (const event of run.events ?? []) lines.set(event.seq, event.text || event.type)
    updateText(view.events, [...lines].sort(([a], [b]) => a - b).map(([, text]) => text).join('\n'))
    view.details.hidden = !lines.size
    if (done && !view.done && run.result) view.details.open = false
    updateText(view.result, typeof run.result === 'string' ? run.result : JSON.stringify(run.result ?? '', null, 2).replace(/^""$/, ''))
    describeRun(view, view.project + ' · Cloud', run.status ?? 'Connecting')
    view!.cancel!.hidden = view.done = done
    view.status = run.status
    renderWork()
  } catch (e) {
    describeRun(view, view.project + ' · Cloud', 'Reconnecting… ' + String(e instanceof Error ? e.message : e))
  } finally { view.busy = false; filterRuns() }
}
async function reconnect() {
  const runs = await call('list')
  for (const run of runs.slice().reverse()) show(run)
  await Promise.all([...cards.keys()].map(refresh))
}
click('refresh', reconnect)
function retry(value?: CloudRequest) {
  pending = value
  $('retry').hidden = !value
  if (value) $('pendingLabel').textContent = 'Unconfirmed cloud request · ' + value.project + ' · ' + value.prompt.slice(0, 80)
}
async function start(args: {prompt:string,project?:string} | undefined, retrying = false) {
  if ($('send').disabled || !args) return
  $('send').disabled = true
  const draft = $('prompt').value
  const feed = $('feed')
  const position = feed.scrollTop
  const following = feed.scrollHeight - feed.clientHeight - position <= 2
  try {
    if (!args.project) {
      await sendLocal(args.prompt)
    } else {
      if (pending && !retrying) throw Error('Retry or dismiss the unconfirmed cloud request first.')
      const { id } = await call('start', args)
      retry()
      show({ ...args, project: args.project, id, at: Date.now() })
      refresh(id)
    }
    if ($('prompt').value === draft && (!retrying || (draftRepository === args.project && draft.trim() === args.prompt))) {
      $('prompt').value = ''
      resetDraft()
    }
    $('notice').textContent = ''
    if (following && feed.scrollTop === position) feed.scrollTop = feed.scrollHeight
  } catch (e) {
    if (args.project && e instanceof Error && e.message !== 'Session changed') retry((await call('state')).pending)
    throw e
  } finally { $('send').disabled = false }
}
click('again', () => start(pending, true))
click('forget', async () => retry((await call('discard')).pending))
function resetDraft() {
  draftRepository = undefined
  writingDraft = false
}
$('prompt').oninput = () => {
  if ($('notice').querySelector('button')) $('notice').textContent = ''
  if (!$('prompt').value) resetDraft()
  else draftRepository ??= destination().repository || ''
}
$('composer').addEventListener('click', event => {
  if (!(event.target instanceof Element) || !event.target.closest('textarea, button, select')) $('prompt').focus()
})
$('composer').onsubmit = e => {
  e.preventDefault()
  const prompt = $('prompt').value.trim()
  if (!prompt) return
  if (!localHome || mutations) return report(Error('Wait for project settings to load, then send again.'))
  const { repository } = destination()
  if (repository && (writingDraft || passage?.prompt === prompt)) return report(Error('Writing passages stay local. Choose Home or a local folder.'))
  if (draftRepository !== undefined && draftRepository !== (repository || '')) {
    const target = repository ? 'cloud · ' + repository : 'local · ' + destination().item!.name
    report(Error('This draft started in ' + (draftRepository || 'local work') + '. '))
    const button = element($('notice'), 'button', 'Move draft to ' + target, () => {
      if (mutations || destination().repository !== repository || writingDraft) return
      draftRepository = repository || ''
      $('notice').textContent = ''
      $('prompt').focus()
    })
    button.focus()
    return
  }
  if (repository && $('write').checked) return report(Error('Choose a local folder for workspace edits or disable edits in Settings.'))
  start({ prompt, project: repository }).catch(report)
}

let workSignature: string | undefined, todayRevision: string | undefined, visit: {key:string,feed:number,list:number} | undefined, more = false
const panel = $('workPanel')
function expandWork(open: boolean) {
  panel.hidden = !open
  $('workToggle').setAttribute('aria-expanded', String(open))
  if (!open) $('workToggle').focus()
}
$('workToggle').onclick = () => expandWork(panel.hidden)
$('work').onkeydown = event => {
  event.stopPropagation()
  if (event.key === 'Escape' && !event.defaultPrevented) expandWork(false)
}
function jump(view: CardView, key: string) {
  visit = { key, feed: $('feed').scrollTop, list: panel.scrollTop }
  $('work').hidden = true
  $('backHome').hidden = false
  openRun(view)
  view.ask?.querySelector('input')?.focus()
}
click('backHome', () => {
  $('backHome').hidden = true
  $('work').hidden = false
  panel.scrollTop = visit!.list
  $('feed').scrollTop = visit!.feed
  const row = Array.from(panel.querySelectorAll<HTMLElement>('[data-target]')).find(el => el.dataset.target === visit!.key)
  const target = row || $('workToggle')
  target.focus({ preventScroll: true })
  visit = undefined
})
function renderWork() {
  const rows: {key:string,title:string,project:string,needs:string,view:CardView}[] = []
  function add(key: string, title: string, project: string, status = '', view?: CardView) {
    if (!view) return
    const needs = /approval/i.test(status) ? 'Approval' : /question|input_needed|waiting_for_input/i.test(status) ? 'Question' : ''
    rows.push({ key, title, project, needs, view })
  }
  for (const run of localHome?.runs ?? []) {
    if (run.active && run.project !== 'home') add('local:' + run.id, run.prompt, run.name, run.status, localViews.get(run.id))
  }
  for (const [id, view] of cards) {
    if (!view.done) add('cloud:' + id, view.box.firstChild!.textContent || id,
      view.project?.replace('https://github.com/', '') + ' · Cloud', view.status, view)
  }
  const signature = JSON.stringify(rows.map(({ view, ...row }) => row))
  if (signature === workSignature) return
  workSignature = signature
  const waiting = rows.filter(r => r.needs)
  $('workCount').textContent = 'Active work · ' + rows.length
  $('workToggle').title = (rows.length - waiting.length) + ' running'
  $('workNeeds').textContent = waiting.length ? waiting.length + (waiting.length === 1 ? ' needs you' : ' need you') : ''
  const previous = (document.activeElement as HTMLElement | null)?.dataset.target
  const list = $('workList')
  list.replaceChildren()
  for (const [label, group] of [['Needs you', waiting], ['Running', rows.filter(r => !r.needs)]] as const) {
    if (!group.length) continue
    element(list, 'strong', label + ' · ' + group.length)
    for (const row of group) {
      const button = element(list, 'button', '', () => jump(row.view, row.key))
      button.dataset.target = row.key
      element(button, 'b', row.title)
      element(button, 'span', row.project + (row.needs ? ' · ' + row.needs : '') + ' ›')
      if (row.key === previous) button.focus({ preventScroll: true })
    }
  }
  if (!rows.length) element(list, 'span', 'No active threads')
  if (previous && document.activeElement === document.body) $('workToggle').focus()
}

async function changeToday(changes: object[], revision?: string) {
  try {
    await syncHome('homePriorities', { revision, changes })
    if ($('notice').textContent.startsWith('Today couldn’t')) $('notice').textContent = ''
  }
  catch {
    todayRevision = undefined
    await syncHome()
    throw Error('Today couldn’t save. Check the latest list and retry. Use up to 100 lines of 500 characters each.')
  }
}
function renderToday(today?: Today) {
  if (!today || todayRevision === today.revision) return
  if (draftDay && today.day !== draftDay) {
    $('todayDraft').value = ''
    $('addList').hidden = true
    draftDay = undefined
    more = false
  }
  const { items, revision } = today
  const done = items.filter(item => item.done).length
  $('todayCount').textContent = 'Today ' + done + '/' + items.length
  const list = $('priorities')
  if (list.contains(document.activeElement) && document.activeElement?.matches('input[type=text]') && list.dataset.day === today.day) return
  list.dataset.day = today.day
  todayRevision = revision
  list.replaceChildren()
  items.forEach(({ id, title, done, run }, index) => {
    if (index === 3) {
      const toggle = element(list, 'button', 'Also today · ' + (items.length - 3), () => {
        more = !more
        toggle.setAttribute('aria-expanded', String(more))
        for (const row of list.querySelectorAll<HTMLElement>('.extra')) row.hidden = !more
      })
      toggle.setAttribute('aria-expanded', String(more))
    }
    const row = element(list, 'div', '')
    row.className = index < 3 ? 'line' : 'line extra'
    row.hidden = index >= 3 && !more
    const check = element(row, 'input', '')
    check.type = 'checkbox'
    check.checked = done
    check.setAttribute('aria-label', (done ? 'Reopen ' : 'Mark done ') + title)
    check.onchange = () => {
      check.disabled = true
      changeToday([{ action:'complete', id, done: !done }], revision).catch(error => {
        check.checked = done
        check.disabled = false
        report(error)
      })
    }
    const input = element(row, 'input', '')
    input.type = 'text'
    input.value = input.title = title
    input.setAttribute('aria-label', 'Priority ' + (index + 1))
    input.onblur = () => {
      if (input.value.trim() !== title && input.value.trim()) {
        changeToday([{ action:'edit', id, title: input.value }], revision).catch(report)
      } else {
        input.value = title
        renderToday(localHome.today)
      }
    }
    input.onkeydown = event => {
      if (event.isComposing) return
      if (event.key === 'Escape') {
        event.preventDefault()
        input.value = title
        input.blur()
      }
      if (event.key === 'Enter') input.blur()
      if (event.altKey && ['ArrowUp','ArrowDown'].includes(event.key) && input.value === title) {
        event.preventDefault()
        const position = index + (event.key === 'ArrowUp' ? 0 : 2)
        if (position < 1 || position > items.length) return
        input.blur()
        if (position > 3) more = true
        changeToday([{ action:'move', id, position }], revision)
          .then(() => list.querySelectorAll<HTMLElement>('input[type=text]')[position - 1]?.focus()).catch(report)
      }
    }
    if (run && localViews.has(run)) {
      element(row, 'button', 'Open ›', () => jump(localViews.get(run)!, id)).dataset.target = id
    }
  })
}
let draftRevision: string | undefined, draftDay: string | undefined
click('addToday', () => {
  $('addList').hidden = !$('addList').hidden
  if (!$('addList').hidden) {
    draftDay = localHome?.today?.day
    draftRevision = todayRevision
    $('todayDraft').focus()
  }
})
click('saveToday', async () => {
  const changes = $('todayDraft').value.split(/\r?\n/).map(line => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim())
    .filter(Boolean).map(title => ({ action:'add', title }))
  if (!changes.length) return
  try { await changeToday(changes, draftRevision) }
  catch (error) { draftRevision = todayRevision; throw error }
  $('todayDraft').value = ''
  $('addList').hidden = true
  $('addToday').focus()
})
$('todayDraft').onkeydown = event => {
  if (event.key === 'Escape') {
    event.preventDefault()
    $('addList').hidden = true
    $('addToday').focus()
  }
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    $('saveToday').click()
  }
}
function showQuestion(view: CardView, run: LocalRun, pending?: QuestionSet) {
  if (view.token === pending?.token) return
  view.token = pending?.token
  view.ask?.remove()
  if (!pending) return
  const box = view.ask = element(view.box, 'div', '')
  const fields = pending.questions.map(q => {
    const label = element(box, 'label', q.question)
    const field = element(label, 'input', '')
    for (const option of q.options || []) {
      element(box, 'button', option.label, () => { field.value = option.label }).title = option.description
    }
    return field
  })
  element(box, 'button', 'Send answer', () => syncHome('homeAnswer',
    { id:run.id, token:pending.token, responses:fields.map(field => field.value) }))
}
