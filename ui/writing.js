const draft = $('draft')
let file, passage
const versions = []
function showSource() {
  $('reading').hidden = true
  $('preview').textContent = 'Preview'
  draft.hidden = false
}
function clearReview() {
  passage = undefined
  $('suggestion').hidden = true
}
async function openDocument(action) {
  if (file && draft.value !== file.original && !confirm('Discard unsaved changes?')) return
  let opened
  try { opened = await call(action) }
  catch (error) {
    if (action === 'newMarkdown' && error.message !== 'Session changed')
      throw Error('Could not create file. Choose an unused .md or .markdown name in a writable folder.')
    throw error
  }
  if (!opened?.name) return
  file = opened
  file.crlf = file.original.includes('\r\n')
  file.raw = file.original
  file.original = anchorDocument(file.raw)
  draft.value = file.original
  draft.disabled = false
  $('filename').textContent = file.name
  $('comments').replaceChildren()
  $('versions').replaceChildren()
  versions.length = 0
  $('saved').textContent = ''
  clearReview()
  showSource()
  pane('Writing')
  draft.focus()
}
click('openFile', () => openDocument('openMarkdown'))
click('newFile', () => openDocument('newMarkdown'))
click('save', async () => {
  if (!file || draft.value === file.original) return
  const target = file
  const content = draft.value
  const raw = target.crlf ? content.replaceAll('\n', '\r\n') : content
  try {
    await call('saveMarkdown', { id: target.id, original: target.raw, content: raw })
    if (file !== target) return
    versions.unshift({ text: target.original, time: new Date().toLocaleTimeString() })
    versions.splice(20)
    target.original = content
    target.raw = raw
    $('saved').dataset.tone = draft.value === content ? 'success' : 'warn'
    $('saved').textContent = draft.value === content ? 'Saved' : 'Unsaved changes'
    renderHistory()
  } catch {
    $('saved').dataset.tone = 'error'
    $('saved').textContent = 'Save failed. Check for external changes. Your draft remains open.'
  }
})
function renderHistory() {
  const box = $('versions')
  box.replaceChildren()
  if (!versions.length) box.textContent = 'No earlier saves in this session.'
  for (const version of versions) {
    const row = element(box, 'details', '')
    element(row, 'summary', 'Before ' + version.time)
    element(row, 'pre', version.text)
    element(row, 'button', 'Restore as draft', () => {
      showSource()
      draft.focus()
      draft.select()
      document.execCommand('insertText', false, version.text)
    })
  }
}
click('history', () => {
  renderHistory()
  $('versions').hidden = !$('versions').hidden
})
for (const command of ['undo', 'redo']) click(command, () => {
  showSource()
  draft.focus()
  document.execCommand(command)
})
click('preview', () => {
  const reading = $('reading')
  if (!reading.hidden) return showSource()
  reading.replaceChildren()
  let code
  for (const line of draft.value.split('\n')) {
    if (line.startsWith('```')) {
      code = code ? null : element(reading, 'pre', '')
    } else if (code) code.append(line + '\n')
    else {
      const heading = line.match(/^(#{1,6}) /)
      const tag = heading ? 'h' + heading[1].length : /^[-*] /.test(line) ? 'li' : line.startsWith('> ') ? 'blockquote' : 'p'
      const node = element(reading, tag, '')
      const parts = line.replace(/^(#{1,6}|>|[-*]) /, '').split(/(\*\*[^*]+\*\*|`[^`]+`)/)
      for (const part of parts) {
        if (part.startsWith('**') && part.endsWith('**')) element(node, 'strong', part.slice(2, -2))
        else if (part.startsWith('`') && part.endsWith('`')) element(node, 'code', part.slice(1, -1))
        else node.append(part)
      }
    }
  }
  draft.hidden = true
  reading.hidden = false
  $('preview').textContent = 'Edit source'
})
draft.oninput = () => {
  $('saved').dataset.tone = 'warn'
  $('saved').textContent = 'Unsaved changes'
}
function selection() {
  const from = draft.selectionStart, to = draft.selectionEnd
  if (draft.hidden || from === to) throw Error('Select a passage in the source first.')
  return { from, to, quote: draft.value.slice(from, to), source: draft.value }
}
function focusPassage(saved) {
  const found = carryPassage(saved.source, saved, draft.value)
  if (found.status !== 'found') throw Error('The passage changed or is ambiguous. Select it again.')
  showSource()
  draft.focus()
  draft.setSelectionRange(found.span.from, found.span.to)
}
function discuss(revise) {
  if (!file) throw Error('Open a Markdown file first.')
  clearReview()
  const selected = selection()
  aside.classList.remove('expanded')
  $('prompt').value = revise ? 'Suggest a revision for this passage in ' + file.name +
    '. Reply with only the replacement Markdown. Do not edit the file.\n\n' + selected.quote :
    'About this passage from ' + file.name + '\n\n' +
    selected.quote.split('\n').map(line => '> ' + line).join('\n') + '\n\n'
  if (revise) passage = { ...selected, id: crypto.randomUUID(), prompt: $('prompt').value.trim() }
  mode.value = 'Local'
  mode.onchange()
  $('prompt').focus()
}
function reviewReply(run) {
  if (!passage || run.revisionId !== passage.id || run.prompt !== passage.prompt ||
      run.status !== 'completed' || !run.output) return
  passage.reply = run.output
  $('before').textContent = passage.quote
  $('after').textContent = passage.reply
  $('suggestion').hidden = false
}
click('discuss', () => discuss(false))
click('suggest', () => discuss(true))
click('reject', clearReview)
click('replace', () => {
  if (!passage?.reply) return
  focusPassage(passage)
  if (document.execCommand('insertText', false, passage.reply)) clearReview()
})
click('comment', () => {
  const saved = selection()
  if (!$('note').value.trim()) return
  const thread = element($('comments'), 'div', '')
  element(thread, 'button', '“' + saved.quote + '”', () => focusPassage(saved))
  element(thread, 'p', $('note').value)
  const reply = element(thread, 'input', '')
  reply.placeholder = 'Reply'
  element(thread, 'button', 'Reply', () => {
    if (reply.value.trim()) thread.insertBefore(element(thread, 'p', reply.value), reply)
    reply.value = ''
  })
  const resolve = element(thread, 'button', 'Resolve', () => {
    const resolved = thread.classList.toggle('resolved')
    resolve.textContent = resolved ? 'Reopen' : 'Resolve'
  })
  $('note').value = ''
})
click('expand', () => aside.classList.toggle('expanded'))
