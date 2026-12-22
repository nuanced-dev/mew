const draft = $('draft')
let file, passage, comments = [], versions = [], dirty = false, pendingWrite, switching = false
function checkpoint() {
  if (!file || switching) return
  dirty = true
  $('checkpoint').textContent = 'Keeping draft…'
  flushDraft().catch(() => {
    $('checkpoint').textContent = 'Recovery storage failed. Save a copy before leaving.'
    $('saveCopy').hidden = false
  })
}
async function flushDraft() {
  if (pendingWrite) return pendingWrite
  if (!dirty) return
  pendingWrite = (async () => {
    while (dirty) {
      dirty = false
      try {
        await call('draftMarkdown', { id: file.id, draft: draft.value,
          review: { comments, passage, note: $('note').value } })
      } catch (error) { dirty = true; throw error }
    }
    $('checkpoint').textContent = 'Draft and review kept locally'
  })()
  try { await pendingWrite } finally { pendingWrite = undefined }
}
window.addEventListener('beforeunload', event => {
  if ((dirty || pendingWrite) && !confirm('Draft recovery is incomplete. Leave anyway?')) {
    event.preventDefault()
    event.returnValue = false
  }
})
async function searchDocuments() {
  const query = $('findDocument').value
  const results = await call('searchMarkdown', { query })
  if ($('findDocument').value !== query) return
  const box = $('documents')
  box.replaceChildren()
  if (!results?.length) box.textContent = 'No matching documents'
  for (const result of results || []) {
    element(box, 'button', (result.dirty ? 'Draft · ' : '') + result.name,
      () => openDocument('recoverMarkdown', { key: result.key }))
  }
}
$('library').ontoggle = () => { if ($('library').open) searchDocuments().catch(report) }
$('findDocument').oninput = () => searchDocuments().catch(report)
$('note').oninput = checkpoint
function showSource() {
  $('reading').hidden = true
  $('preview').textContent = 'Preview'
  draft.hidden = false
}
function clearReview() {
  passage = undefined
  $('suggestion').hidden = true
}
async function openDocument(action, args) {
  if (switching) return
  switching = true
  $('Writing').inert = true
  try {
    if (action !== 'copyMarkdown') await flushDraft()
    const opened = await call(action, args)
    if (!opened?.name) return
    if (action === 'copyMarkdown') {
      $('saved').textContent = 'Copy saved as ' + opened.name
      return
    }
    file = opened
    file.crlf = file.original.includes('\r\n')
    file.raw = file.original
    file.original = anchorDocument(file.raw)
    draft.value = file.draft ?? file.original
    draft.disabled = false
    $('filename').textContent = file.name
    $('comments').replaceChildren()
    $('versions').replaceChildren()
    $('versions').hidden = true
    $('library').open = false
    versions = file.versions || []
    comments = file.review?.comments || []
    comments.forEach(renderComment)
    $('note').value = file.review?.note || ''
    $('checkpoint').textContent = ''
    $('conflict').hidden = !file.conflict
    $('disk').textContent = file.conflict ? file.disk : ''
    $('save').disabled = file.conflict || file.detached
    $('saveCopy').hidden = false
    $('saved').textContent = file.conflict ? 'File changed. Compare both versions or save a copy.' :
      file.detached ? 'Recovered snapshot. Open the original to verify it before saving, or save a copy.' :
      draft.value !== file.original ? 'Recovered unsaved draft' : ''
    clearReview()
    passage = file.review?.passage
    if (passage?.reply) showSuggestion()
    showSource()
    pane('Writing')
  } catch (error) {
    if (error.message === 'Session changed') throw error
    throw Error('Could not open or create this document. Check permissions, storage and the file name.')
  } finally {
    switching = false
    $('Writing').inert = false
    draft.focus()
  }
}
click('openFile', () => openDocument('openMarkdown'))
click('newFile', () => openDocument('newMarkdown'))
click('saveCopy', () => openDocument('copyMarkdown', { id: file.id, content: draft.value }))
click('takeDisk', () => openDocument('takeDiskMarkdown', { id: file.id }))
click('save', async () => {
  if (!file || switching || draft.value === file.original) return
  switching = true
  $('Writing').inert = true
  const content = draft.value
  const raw = file.crlf ? content.replaceAll('\n', '\r\n') : content
  try {
    await flushDraft()
    const result = await call('saveMarkdown', { id: file.id, original: file.raw, content: raw })
    versions = result.versions
    file.original = content
    file.raw = raw
    $('saved').dataset.tone = 'success'
    $('saved').textContent = 'Saved'
    renderHistory()
  } catch {
    $('saved').dataset.tone = 'error'
    $('saved').textContent = 'Save unconfirmed. Open the file again to compare or save a new copy.'
  } finally {
    switching = false
    $('Writing').inert = false
  }
})
function renderHistory() {
  const box = $('versions')
  box.replaceChildren()
  if (!versions.length) box.textContent = 'No earlier saves for this document.'
  for (const version of versions) {
    const row = element(box, 'details', '')
    element(row, 'summary', 'Before ' + version.time)
    element(row, 'pre', version.text)
    element(row, 'button', 'Restore as draft', () => {
      showSource()
      draft.focus()
      draft.select()
      if (!document.execCommand(version.text ? 'insertText' : 'delete', false, version.text)) {
        draft.value = version.text
        draft.oninput()
      }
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
  checkpoint()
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
  const selected = selection()
  if ($('prompt').value) throw Error('Send or clear your draft before discussing a passage.')
  clearReview()
  aside.classList.remove('expanded')
  $('prompt').value = revise ? 'Suggest a revision for this passage in ' + file.name +
    '. Reply with only the replacement Markdown. Do not edit the file.\n\n' + selected.quote :
    'About this passage from ' + file.name + '\n\n' +
    selected.quote.split('\n').map(line => '> ' + line).join('\n') + '\n\n'
  if (revise) passage = { ...selected, id: crypto.randomUUID(), prompt: $('prompt').value.trim() }
  checkpoint()
  writingDraft = true
  draftRepository = ''
  if (destination().repository) return selectProject('homeSelect', 'home').then(() => $('prompt').focus())
  $('prompt').focus()
}
function reviewReply(run) {
  if (!passage || run.revisionId !== passage.id || run.prompt !== passage.prompt ||
      run.status !== 'completed' || !run.output) return
  if (switching || passage.reply === run.output) return
  passage.reply = run.output
  showSuggestion()
  checkpoint()
}
function showSuggestion() {
  $('before').textContent = passage.quote
  $('after').textContent = passage.reply
  $('suggestion').hidden = false
}
click('discuss', () => discuss(false))
click('suggest', () => discuss(true))
click('reject', () => {
  clearReview()
  checkpoint()
  showSource()
  draft.focus({ preventScroll: true })
})
click('replace', () => {
  if (!passage?.reply) return
  focusPassage(passage)
  if (document.execCommand('insertText', false, passage.reply)) { clearReview(); checkpoint() }
})
click('comment', () => {
  const saved = selection()
  if (!$('note').value.trim()) return
  const comment = { ...saved, messages: [$('note').value] }
  comments.push(comment)
  renderComment(comment)
  $('note').value = ''
  checkpoint()
})
function renderComment(saved) {
  const thread = element($('comments'), 'div', '')
  element(thread, 'button', '“' + saved.quote + '”', () => focusPassage(saved))
  for (const message of saved.messages) element(thread, 'p', message)
  const reply = element(thread, 'input', '')
  reply.placeholder = 'Reply'
  reply.value = saved.reply || ''
  reply.oninput = () => { saved.reply = reply.value; checkpoint() }
  element(thread, 'button', 'Reply', () => {
    if (!reply.value.trim()) return
    saved.messages.push(reply.value)
    thread.insertBefore(element(thread, 'p', reply.value), reply)
    saved.reply = reply.value = ''
    checkpoint()
  })
  thread.classList.toggle('resolved', !!saved.resolved)
  const resolve = element(thread, 'button', saved.resolved ? 'Reopen' : 'Resolve', () => {
    saved.resolved = thread.classList.toggle('resolved')
    resolve.textContent = saved.resolved ? 'Reopen' : 'Resolve'
    checkpoint()
  })
}
click('expand', () => aside.classList.toggle('expanded'))
