// Mew owns the side panels and native file actions. Keep the editor mounted when a panel covers it.
let activePanel = '',
  modelList = [],
  menuOpen = false
const browserPanel = name => name === 'Projects' || name === 'Recent'

function panelChanged(name) {
  const browse = browserPanel(name)
  activePanel = name
  menuOpen = false
  aside.dataset.panel = name
  $('workspace').classList.toggle('full-settings', name === 'Settings')
  $('title').hidden = browse
  $('browserTabs').hidden = $('browseActions').hidden = !browse
  for (const button of document.querySelectorAll('.mew-nav button')) {
    const open = button.getAttribute('aria-controls')?.split(' ').includes(name)
    button.setAttribute('aria-expanded', String(!!open))
  }
  if (name === 'Settings') $('close').focus({ preventScroll: true })
  if (name === 'Writing' && file)
    requestAnimationFrame(() => {
      if (activePanel === 'Writing') draft.focus()
    })
}
function togglePane(name) {
  if (name === activePanel || (browserPanel(name) && browserPanel(activePanel))) return closePane()
  pane(name)
  if (name === 'Writing' && !file) $('openFile').focus()
}

function prepareProject(row, button, item, state) {
  button.textContent = item.name
  row.dataset.project = item.id
  if (!item.path) return
  const controls = [...row.children].slice(1)
  const group = state.threadBooks?.[item.id]
  const title = group?.entries.find(entry => entry.id === group.current)?.name
  const active = state.runs.find(r => r.project === item.id && r.active)
  const summary = active?.status || (item.repository ? 'Cloud' : title || 'Local')
  element(button, 'small', summary)
  const details = element(row, 'details', '')
  element(details, 'summary', 'Manage project')
  details.append(...controls)
}

function selectModel(id, value) {
  const select = $(id)
  if (value && ![...select.options].some(item => item.value === value)) select.add(new Option(value, value))
  select.value = value || ''
}
function populateModels(state) {
  for (const [id, value] of [
    ['model', settings.model],
    ['childModel', state.childModel],
    ['automationModel', state.automationModel]
  ]) {
    $(id).replaceChildren(new Option('Codex default', ''))
    for (const model of modelList) $(id).add(new Option(model.name || model.id, model.id))
    selectModel(id, value)
  }
}
function onConnection(state) {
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
function toggleFileMenu() {
  menuOpen = !menuOpen
  workspaceHost.updateFileTools()
  if (menuOpen) $('newFile').focus()
  else draft.focus()
}
function renderPanels(chrome) {
  const open = !!file && activePanel === 'Writing'
  const expanded = aside.classList.contains('expanded')
  $('workspace').classList.toggle('home-split', open && !expanded)
  $('workspace').classList.toggle('full-document', open && expanded)
  $('paneHeader').hidden = open
  $('editingTools').hidden = $('fileCommands').hidden = !file
  $('fileMenu').hidden = !!file && !menuOpen
  $('fileMenu').classList.toggle('floating', !!file)
  if (!open) $('selectionActions')?.setAttribute('hidden', '')
  chrome({
    open,
    expanded,
    menuOpen,
    title: file?.name,
    content: draft.value,
    error: $('saved').textContent,
    saveState: file?.conflict
      ? 'conflict'
      : file?.detached
        ? 'missing'
        : draft.value !== file?.original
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
  ]) {
    element(comparison, 'strong', title)
    const rows = source.slice(start, Math.min(start + 24, source.length - end))
    const text = rows.map((line, index) => mark + ' ' + (start + index + 1) + '  ' + line.slice(0, 500)).join('\n')
    const more = source.length - start - end > 24 || rows.some(line => line.length > 500)
    element(comparison, 'pre', (text || 'No changed lines') + (more ? '\n…' : '')).dataset.delta = mark
  }
}

function configurePanels() {
  $('homeView').addEventListener(
    'scroll',
    event => {
      if (event.target.matches?.('.chat-log'))
        event.target.toggleAttribute('data-reading', event.target.scrollTop > 1)
    },
    true
  )
  const rejectFiles = event => {
    const data = event.clipboardData || event.dataTransfer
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
    if (event.target.closest('#history,#preview,#save,#saveCopy')) hideFileMenu()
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
      if (menuOpen && !event.target.closest('#fileMenu,#fileToggle')) hideFileMenu()
    },
    true
  )
  let frame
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
