// Mew owns the side panels and native file actions. Keep the editor mounted when a panel covers it.
let activePanel = '',
  modelList: NonNullable<ProviderState['models']> = [],
  menuOpen = false
const browserPanel = (name:string) => name === 'Projects' || name === 'Recent'

function panelChanged(name:string) {
  const browse = browserPanel(name)
  activePanel = name
  if (name !== 'Recent') $('runWarning').textContent = ''
  menuOpen = false
  aside.dataset.panel = name
  $('workspace').classList.toggle('full-settings', name === 'Settings')
  $('title').hidden = browse
  $('browserTabs').hidden = $('browseActions').hidden = !browse
  for (const button of document.querySelectorAll<HTMLElement>('.mew-nav button')) {
    const open = button.getAttribute('aria-controls')?.split(' ').includes(name)
    button.setAttribute('aria-expanded', String(!!open))
  }
  if (name === 'Settings' || name === 'RunReview') $('close').focus({ preventScroll: true })
  if (name === 'Writing' && file)
    requestAnimationFrame(() => {
      if (activePanel === 'Writing') draft.focus()
    })
}
function togglePane(name:string) {
  if (name === activePanel || (browserPanel(name) && browserPanel(activePanel))) return closePane()
  pane(name)
  if (name === 'Writing' && !file) $('openFile').focus()
}

function disclosure(control:HTMLElement) {
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  icon.setAttribute('viewBox', '0 0 16 16')
  icon.setAttribute('aria-hidden', 'true')
  icon.classList.add('mew-chevron')
  for (const d of ['M6 4l4 4-4 4', 'M4 6l4 4 4-4']) {
    const path = document.createElementNS(icon.namespaceURI, 'path')
    path.setAttribute('d', d)
    icon.append(path)
  }
  control.prepend(icon)
}

function runLabel(row?: LocalRun) {
  if (!row) return 'New'
  if (row.active) return /question/i.test(row.status) ? 'Question' : 'Running'
  if (/^(success|succeeded|done|complete|completed)$/i.test(row.status)) return 'Completed'
  if (/^cancel(l)?ed$/i.test(row.status)) return 'Cancelled'
  const status = row.status || ''
  return status.charAt(0).toUpperCase() + status.slice(1).replaceAll('_', ' ')
}
const expandedProjects = new Set()
function prepareProject(row:HTMLElement, button:HTMLButtonElement, item:Project, state:HomeSnapshot) {
  button.textContent = item.name
  button.className = 'project-name'
  row.dataset.project = item.id
  const id = item.id
  const controls = [...row.children].slice(1)
  const line = element(row, 'div', '')
  line.className = 'project-row'
  line.append(button)
  if (!item.path) return
  const group = state.threadBooks?.[id] || { current:id, entries:[{id, name:'Original thread'}] }
  const rows = state.runs.filter(r => r.project === id && !r.automation)
  const active = rows.find(r => r.active)
  const cloud = !active && item.repository
  const info = element(button, 'small', cloud ? 'Cloud' : group.entries.length + (group.entries.length === 1 ? ' thread' : ' threads'))
  if (active) {
    info.classList.add('running')
    info.setAttribute('aria-label', 'Running · ' + info.textContent)
  }
  const tree = element(row, 'div', '')
  tree.className = 'project-threads'
  tree.id = 'threads-' + id
  const toggle = element(line, 'button', '', () => expand(tree.hidden))
  line.prepend(toggle)
  disclosure(toggle)
  toggle.setAttribute('aria-controls', tree.id)
  function expand(open:boolean) {
    if (open) expandedProjects.add(id)
    else expandedProjects.delete(id)
    toggle.setAttribute('aria-label', (open ? 'Collapse ' : 'Expand ') + item.name)
    toggle.setAttribute('aria-expanded', String(open))
    tree.hidden = !open
  }
  expand(expandedProjects.has(id))
  const current = group.entries.find(entry => entry.id === group.current)
  const change = (action:string, extra?:object) => syncHome(action, { id, current:group.current, ...extra })
  if (cloud) {
    element(tree, 'small', 'Cloud messages go to ' + item.repository!.replace('https://github.com/', '') +
      '. Use the local folder in Manage project to open local threads.')
  } else {
    for (const entry of group.entries) {
      const latest = rows.findLast(run => (run.group || id) === entry.id)
      const title = latest && /^(Original thread|Thread \d+)$/.test(entry.name) ? latest.prompt : entry.name
      const link = element(tree, 'button', '', async () => {
        if (entry !== current) await change('homeRestoreThread', { thread:entry.id })
        await selectProject('homeSelect', id)
        closePane()
      })
      link.className = 'thread-link'
      link.disabled = !!active && entry !== current
      if (entry === current && state.selected === id && !state.repository) link.setAttribute('aria-current', 'page')
      link.title = link.disabled ? 'Finish the active task before changing threads.' : title
      element(link, 'span', title)
      element(link, 'small', runLabel(latest))
    }
    if (!active && rows.some(run => (run.group || id) === group.current)) {
      element(tree, 'button', '+ New thread', async () => {
        await change('homeNewThread')
        await selectProject('homeSelect', id)
        closePane()
      }).className = 'new-thread'
    } else if (active) info.title = 'Finish this task before starting a new thread.'
  }
  const manage = element(tree, 'details', '')
  disclosure(element(manage, 'summary', 'Manage project'))
  manage.append(...controls)
  for (const summary of manage.querySelectorAll<HTMLElement>('details > summary')) {
    if (!summary.querySelector<HTMLElement>('svg')) disclosure(summary)
  }
  if (!active && !cloud && current) {
    const name = element(manage, 'input', '')
    name.setAttribute('aria-label', 'Thread name')
    name.value = current.name
    name.maxLength = 100
    element(manage, 'button', 'Rename thread', () => change('homeRenameThread', { thread:current.id, name:name.value }))
  }
}

function selectModel(id:string, value?:string) {
  const select = $(id) as HTMLSelectElement
  if (value && ![...select.options].some(item => item.value === value)) select.add(new Option(value.replace(/^gpt-/i, 'GPT-'), value))
  select.value = value || ''
}
function populateModels(state:HomeSnapshot) {
  for (const [id, value] of [
    ['model', settings.model],
    ['childModel', state.childModel],
    ['automationModel', state.automationModel]
  ] as const) {
    $(id).replaceChildren(new Option('Codex default', ''))
    for (const model of modelList) (document.getElementById(id) as HTMLSelectElement).add(new Option(model.name || model.id, model.id))
    selectModel(id, value)
  }
}
function showUsage(lines:string[]) {
  const usage = $('usage')
  usage.replaceChildren()
  if (!lines.length) usage.textContent = 'Usage unavailable'
  for (const line of lines) {
    const row = element(usage, 'span', '')
    const [label, detail] = line.split(' · ', 2)
    element(row, 'span', label)
    if (detail) element(row, 'strong', detail)
  }
}
function onConnection(state:ProviderState | null) {
  modelList = state?.models || []
  if (localHome) populateModels(localHome)
  const status = $('connection')
  status.textContent = state?.status || 'Could not verify connection. Try again.'
  status.dataset.tone = state ? statusTone(state.status) : 'error'
  status.title = state?.accountLabel || ''
}

function hideFileMenu() {
  if (!file || !menuOpen) return
  menuOpen = false
  workspaceHost.updateFileTools()
}
function showUnsentNotes() {
  const list = $('unsentList')
  const notes = file.review?.noteDrafts ?? []
  $('unsentNotes').hidden = !notes.length
  list.replaceChildren()
  for (const note of notes) {
    const card = element(list, 'div', '')
    const reply = note.kind === 'reply'
    const thread = reply ? file.review?.annotations?.find(t => t.id === note.threadId) : undefined
    element(card, 'strong', reply ? thread?.quote || 'Earlier reply' : note.passage.quote)
    element(card, 'p', note.text)
    const placed = reply ? thread?.status === 'open' && !thread.detached && pendingEdit(thread)?.id === note.editId
      : note.source === draft.value
    if (placed) {
      element(card, 'button', reply ? 'Open reply' : 'Select passage to comment', () => {
        hideFileMenu()
        showSource()
        draft.focus()
        if (reply) draft.reveal?.(note.threadId)
        else if (draft.value === note.source) draft.setSelectionRange(note.passage.from, note.passage.to)
      })
    } else {
      element(card, 'small', 'Original passage or review changed. Copy this text to keep working.')
      element(card, 'button', 'Discard draft…', () => {
        if (!confirm('Discard this unsent draft?')) return
        file.review!.noteDrafts = file.review!.noteDrafts!.filter(item => item !== note)
        checkpoint()
        showUnsentNotes()
        $('newFile').focus()
      })
    }
  }
}
function toggleFileMenu() {
  menuOpen = !menuOpen
  workspaceHost.updateFileTools()
  if (menuOpen) {
    showUnsentNotes()
    $('newFile').focus()
  }
  else draft.focus()
}
function renderPanels(chrome: ReturnType<typeof MewUI.chrome>) {
  const open = !!file && activePanel === 'Writing'
  const expanded = aside.classList.contains('expanded')
  $('workspace').classList.toggle('home-split', open && !expanded)
  $('workspace').classList.toggle('full-document', open && expanded)
  $('paneHeader').hidden = open
  $('editingTools').hidden = $('fileCommands').hidden = !file
  $('fileMenu').hidden = !!file && !menuOpen
  $('fileMenu').classList.toggle('floating', !!file)
  if (!open) $('selectionActions')?.setAttribute('hidden', '')
  const recoveryFailed = !$('retryReview').hidden
  chrome({
    open,
    expanded,
    menuOpen,
    title: file?.name,
    content: draft.value,
    error: recoveryFailed ? $('checkpoint').textContent : $('saved').textContent,
    saveState: file?.conflict
      ? 'conflict'
      : file?.detached
        ? 'missing'
        : recoveryFailed || draft.value !== file?.original
          ? 'dirty'
          : 'saved'
  })
}
function fileUpdated() {
  if (!file?.conflict) return
  const comparison = $('comparison')
  const lines = anchorDocument(file.disk).split('\n'),
    local = draft.value.split('\n')
  let start = 0,
    end = 0
  while (start < local.length && start < lines.length && local[start] === lines[start]) start++
  while (start + end < Math.min(lines.length, local.length) && lines.at(-end - 1) === local.at(-end - 1)) end++
  comparison.replaceChildren()
  for (const [title, mark, source] of [
    ['Your draft', '−', local],
    ['Disk version', '+', lines]
  ] as const) {
    element(comparison, 'strong', title)
    const rows = source.slice(start, Math.min(start + 24, source.length - end))
    const text = rows.map((line, index) => mark + ' ' + (start + index + 1) + '  ' + line.slice(0, 500)).join('\n')
    const more = source.length - start - end > 24 || rows.some(line => line.length > 500)
    element(comparison, 'pre', (text || 'No changed lines') + (more ? '\n…' : '')).dataset.delta = mark
  }
}

// FileEditor provides the rows in passage order, with same-line dots just
// 9px apart. Leave 2px between the 26px buttons. Subtracting the required
// spacing turns collisions into descending offsets. Pool each such group
// around its mean so a dense stack stays centered on the affected lines.
function markerPositions(tops:number[]) {
  const pitch = 28
  const groups = []
  for (const [index, top] of tops.entries()) {
    let offset = top - index * pitch
    let count = 1
    while (groups.length && groups.at(-1)!.offset > offset) {
      const previous = groups.pop()!
      offset = (previous.offset * previous.count + offset * count) / (previous.count + count)
      count += previous.count
    }
    groups.push({ offset, count })
  }
  const positions = []
  for (const { offset, count } of groups)
    for (let i = 0; i < count; i++) positions.push(Math.max(0, offset) + positions.length * pitch)
  return positions
}

function watchCommentMarkers(editor:HTMLElement) {
  // Returning to the passage by keyboard must not leave the focused action
  // under a review. Use the shared toggle so its reply and expanded state
  // follow the same path as a pointer dismissal.
  editor.addEventListener('focusin', ({ target, relatedTarget }) => {
    if (!(target instanceof Element)) return
    const fromReview = relatedTarget instanceof Element && relatedTarget.closest('.sg-dot-row')
    if (target.closest('.selection-comment,.sg-edit-controls,.sg-layer.is-creating') ||
        (fromReview && target.matches('.cm-content')))
      editor.querySelector<HTMLElement>('.sg-dot-row>.sg-dot[aria-expanded=true]')?.click()
  })
  // Fit an open review without scrolling the marker out from under the
  // pointer. A growing reply can change which side has enough room.
  let popup: HTMLElement | null
  function fitReview() {
    if (!popup?.offsetParent) return
    const bounds = editor.getBoundingClientRect()
    const row = popup.offsetParent.getBoundingClientRect()
    const start = row.top + popup.offsetTop
    const end = bounds.bottom - popup.offsetHeight - 8
    const above = row.top - popup.offsetHeight - 8
    const top = start > end && above >= bounds.top + 8 ? above : Math.min(start, end)
    popup.style.translate = '0 ' + Math.round(Math.max(bounds.top + 8, top) - start) + 'px'
  }
  const resize = new ResizeObserver(fitReview)
  // Read the component's inline offsets, never the adjusted screen position.
  new MutationObserver(changes => {
    if (!changes.some(({ target }) => target === editor || target instanceof Element && target.matches('.editor,.sg-layer.is-quiet,.sg-dot-row'))) return
    const rows = [...editor.querySelectorAll<HTMLElement>('.sg-layer.is-quiet > .sg-dot-row')]
    // Detached comments appear last in the DOM and at the top of the gutter.
    if (rows.some(row => row.classList.contains('is-detached')))
      rows.sort((a, b) => parseFloat(a.style.top) - parseFloat(b.style.top))
    const tops = rows.map(row => parseFloat(row.style.top))
    const positions = markerPositions(tops)
    rows.forEach((row, i) => {
      const delta = Math.round(positions[i] - tops[i])
      const margin = delta ? delta + 'px' : ''
      if (row.style.marginTop !== margin) row.style.marginTop = margin
    })
    const next = editor.querySelector<HTMLElement>('.sg-layer.is-quiet .sg-thread.is-popover')
    if (next !== popup) {
      resize.disconnect()
      popup = next
      if (popup) {
        resize.observe(popup)
        resize.observe(editor)
      }
    }
    // The editor can finish measuring wrapped lines after the review opens,
    // moving its anchor without resizing either the popup or the viewport.
    if (popup) fitReview()
  }).observe(editor, { childList: true, subtree: true, attributeFilter: ['style'] })
}

function configurePanels() {
  watchCommentMarkers($('fileEditor'))
  for (const summary of document.querySelectorAll<HTMLElement>('#Settings summary,#conflict summary,#fileMenu summary'))
    disclosure(summary)
  // Retrying storage belongs to the open editor. Let the button's click
  // through without treating its pointer press as a click outside the comment.
  window.addEventListener('pointerdown', event => {
    if (event.button === 0 && event.target === $('retryReview') && $('fileEditor').contains(document.activeElement))
      event.stopPropagation()
  }, true)
  const add = $('addProject')
  add.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || !add.open) return
    event.preventDefault()
    add.open = false
    add.querySelector<HTMLElement>('summary')?.focus()
  })
  $('fileEditor').addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.isComposing) return
    const marker = (event.target as Element).closest('.sg-dot-row')?.querySelector<HTMLElement>('button[aria-expanded]')
    if (marker && !event.defaultPrevented) {
      if (event.target === marker && marker.getAttribute('aria-expanded') === 'true') {
        event.preventDefault()
        marker.click()
      } else if ((event.target as Element).closest('[role=dialog]')) marker.focus({ preventScroll: true })
    }
    if (event.defaultPrevented && event.target instanceof Element && event.target.matches('.cm-content') &&
        document.activeElement === document.body && !$('fileEditor').querySelector<HTMLElement>('[role=dialog],[role=menu]')) closePane()
  })
  $('homeView').addEventListener(
    'scroll',
    event => {
      if (event.target instanceof HTMLElement && event.target.matches('.chat-log'))
        event.target.toggleAttribute('data-reading', event.target.scrollTop > 1)
    },
    true
  )
  const rejectFiles = (event: Event) => {
    const data = event instanceof ClipboardEvent ? event.clipboardData : event instanceof DragEvent ? event.dataTransfer : null
    if (!data || (![...data.items].some(item => item.kind === 'file') && !data.types.includes('Files'))) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (event.type !== 'dragover')
      report(Error('This destination supports text only. Paste the text you want to send.'))
  }
  for (const type of ['paste', 'dragover', 'drop']) $('homeView').addEventListener(type, rejectFiles, true)
  $('copyConflict').onclick = () => $('saveCopy').click()
  $('fullText').onclick = () => {
    const visible = $('disk').hidden
    $('disk').hidden = !visible
    $('fullText').setAttribute('aria-expanded', String(visible))
    $('fullText').textContent = visible ? 'Hide full file' : 'Full file'
  }
  $('conflict').addEventListener('toggle', () => {
    if ($('conflict').open) fileUpdated()
  })
  $('fileMenu').addEventListener('click', event => {
    if ((event.target as Element).closest('#history,#preview,#save,#saveCopy')) hideFileMenu()
  })
  $('versions').addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
    event.preventDefault()
    $('versions').querySelector<HTMLElement>('button')?.click()
  })
  document.addEventListener(
    'keydown',
    event => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented || !menuOpen) return
      event.preventDefault()
      hideFileMenu()
      draft.focus()
    },
    true
  )
  document.addEventListener(
    'pointerdown',
    event => {
      if (menuOpen && !(event.target as Element).closest('#fileMenu,#fileToggle')) hideFileMenu()
    },
    true
  )
  let frame: number | undefined
  function selectionChanged() {
    if (frame || activePanel !== 'Writing' || !file) return
    frame = requestAnimationFrame(() => {
      frame = undefined
      const node = $('selectionActions')
      if (!node) return
      node.hidden = activePanel !== 'Writing' || draft.hidden || draft.selectionStart === draft.selectionEnd
    })
  }
  for (const event of ['selectionchange', 'pointerup', 'keyup']) document.addEventListener(event, selectionChanged)
}
