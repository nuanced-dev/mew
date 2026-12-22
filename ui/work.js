let workSignature, todayRevision, visit, more = false
const panel = $('workPanel')
function expandWork(open) {
  panel.hidden = !open
  $('workToggle').setAttribute('aria-expanded', String(open))
  if (!open) $('workToggle').focus()
}
$('workToggle').onclick = () => expandWork(panel.hidden)
$('work').onkeydown = event => {
  event.stopPropagation()
  if (event.key === 'Escape' && !event.defaultPrevented) expandWork(false)
}
function jump(view, key) {
  visit = { key, feed: $('feed').scrollTop, list: panel.scrollTop }
  $('work').hidden = true
  $('backHome').hidden = false
  openRun(view)
  view.ask?.querySelector('input')?.focus()
}
click('backHome', () => {
  $('backHome').hidden = true
  $('work').hidden = false
  panel.scrollTop = visit.list
  $('feed').scrollTop = visit.feed
  const row = Array.from(panel.querySelectorAll('[data-target]')).find(el => el.dataset.target === visit.key)
  const target = row || $('workToggle')
  target.focus({ preventScroll: true })
  visit = undefined
})
function renderWork() {
  const rows = []
  function add(key, title, project, status, view) {
    const needs = /approval/i.test(status) ? 'Approval' : /question|input_needed|waiting_for_input/i.test(status) ? 'Question' : ''
    rows.push({ key, title, project, needs, view })
  }
  for (const run of localHome?.runs ?? []) {
    if (run.active && run.project !== 'home') add('local:' + run.id, run.prompt, run.name, run.status, localViews.get(run.id))
  }
  for (const [id, view] of cards) {
    if (!view.done) add('cloud:' + id, view.box.firstChild.textContent || id,
      view.project?.replace('https://github.com/', '') + ' · Cloud', view.status, view)
  }
  const signature = JSON.stringify(rows.map(({ view, ...row }) => row))
  if (signature === workSignature) return
  workSignature = signature
  const waiting = rows.filter(r => r.needs)
  $('workCount').textContent = 'Active work · ' + rows.length
  $('workToggle').title = (rows.length - waiting.length) + ' running'
  $('workNeeds').textContent = waiting.length ? waiting.length + (waiting.length === 1 ? ' needs you' : ' need you') : ''
  const previous = document.activeElement.dataset.target
  const list = $('workList')
  list.replaceChildren()
  for (const [label, group] of [['Needs you', waiting], ['Running', rows.filter(r => !r.needs)]]) {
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

async function changeToday(changes, revision) {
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
function renderToday(today) {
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
  if (list.contains(document.activeElement) && document.activeElement.matches('input[type=text]') && list.dataset.day === today.day) return
  list.dataset.day = today.day
  todayRevision = revision
  list.replaceChildren()
  items.forEach(({ id, title, done, run }, index) => {
    if (index === 3) {
      const toggle = element(list, 'button', 'Also today · ' + (items.length - 3), () => {
        more = !more
        toggle.setAttribute('aria-expanded', String(more))
        for (const row of list.querySelectorAll('.extra')) row.hidden = !more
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
          .then(() => list.querySelectorAll('input[type=text]')[position - 1]?.focus()).catch(report)
      }
    }
    if (run && localViews.has(run)) {
      element(row, 'button', 'Open ›', () => jump(localViews.get(run), id)).dataset.target = id
    }
  })
}
let draftRevision, draftDay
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
function showQuestion(view, run, pending) {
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
