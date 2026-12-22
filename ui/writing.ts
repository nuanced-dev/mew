const draft: Editor = workspaceHost.editor({
  unavailable(owner, candidate) {
    return reviewUnavailable(file, passage, owner, candidate)
  },
  verify(owner, threadId, range, content, replacement) {
    if (switching || content !== draft.value) return false
    const reason = reviewUnavailable(file, passage, owner, { threadId, range, content, replacement })
    if ($('reviewError')) $('reviewError').textContent = reason || ''
    return !reason
  },
  drafts(opened) {
    return documentDrafts(opened, () => file === opened ? draft.value : undefined, noteDrafts => {
      if (file !== opened || switching) throw Error('The document changed.')
      file.review = { ...file.review, noteDrafts }
      checkpoint()
    })
  },
  reviewed(id) {
    if ($('reviewError')) $('reviewError').textContent = ''
    if (passage?.id !== id) return
    clearReview()
    checkpoint()
  },
  recoverRange(thread, text) {
    const { anchor, quote } = thread
    if (thread.detached || !anchor || anchor.gone || !quote || anchor.text !== quote) return
    const saved = file.review?.passage
    if (saved?.id === thread.id) return carryPassage(saved.source, saved, text).span
    const previous = file.review?.annotationSource
    if (typeof previous === 'string') return carryPassage(previous, { ...anchor, quote }, text).span
    // Older files had no snapshot. Only accept proven unique quotes.
    const from = text.indexOf(quote)
    if (anchor.unique && from >= 0 && from === text.lastIndexOf(quote))
      return { from, to: from + quote.length }
  },
  annotations(items, noteDrafts = file.review?.noteDrafts) {
    file.review = { ...file.review, annotations: items, noteDrafts }
    checkpoint()
  },
  edit(items) {
    file.review = { ...file.review, annotations: items }
    draft.oninput()
  }
})
let file: OpenFile, passage: Passage | undefined, comments: CommentNote[] = [], versions: Version[] = [], dirty = false, pendingWrite: Promise<void> | undefined, switching = false
const retryReview = $('retryReview')
let retryField: HTMLElement | undefined
// A pointer retry should not dismiss the inline comment being recovered.
retryReview.onmousedown = event => { if (event.button === 0) event.preventDefault() }
retryReview.onclick = () => {
  if (!pendingWrite && dirty && !switching) checkpoint()
}
function checkpoint() {
  if (!file || switching) return
  dirty = true
  if (pendingWrite) return
  if (retryReview.hidden) {
    $('checkpoint').dataset.tone = 'warn'
    $('checkpoint').textContent = 'Keeping draft…'
  }
  flushDraft().catch(error => {
    if (error instanceof Error && error.message === 'Session changed') return
    const active = document.activeElement
    if ($('Writing').contains(active) && active instanceof HTMLElement && active.matches('textarea,input')) retryField = active
    $('checkpoint').dataset.tone = 'error'
    $('checkpoint').textContent = 'Draft not saved. Markdown copies omit comments and replies.'
    $('saveCopy').hidden = false
    retryReview.hidden = false
    workspaceHost.updateFileTools?.()
  })
}
async function flushDraft() {
  if (pendingWrite) return pendingWrite
  if (!dirty) return
  if (!retryReview.hidden) retryReview.setAttribute('aria-disabled', 'true')
  pendingWrite = (async () => {
    while (dirty) {
      dirty = false
      try {
        await call('draftMarkdown', { id: file.id, draft: draft.value,
          review: { annotations: file.review?.annotations, noteDrafts: file.review?.noteDrafts,
            annotationSource: file.review?.annotations?.length ? draft.value : undefined, comments, passage, note: $('note').value } })
      } catch (error) { dirty = true; throw error }
    }
    const recovered = !retryReview.hidden
    $('checkpoint').dataset.tone = 'success'
    $('checkpoint').textContent = 'Draft and review kept locally'
    if (recovered) {
      if (document.activeElement === retryReview) {
        if (retryField?.getClientRects().length) retryField.focus({ preventScroll: true })
        else draft.focus()
      }
      retryField = undefined
      retryReview.hidden = true
      workspaceHost.updateFileTools?.()
    }
  })()
  try { await pendingWrite } finally {
    pendingWrite = undefined
    retryReview.removeAttribute('aria-disabled')
  }
}
window.addEventListener('beforeunload', event => {
  if (!signingOut && (dirty || pendingWrite || workspaceHost.unsaved?.()) && !confirm('Draft recovery is incomplete. Leave anyway?')) {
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
  if ($('reviewError')) $('reviewError').textContent = ''
  passage = undefined
  $('suggestion').hidden = true
}
async function compareDisk() {
  if (!workspaceHost.fileUpdated || !file || file.detached) return false
  const next = await call('compareMarkdown', { id: file.id })
  if (!next.conflict) return false
  file.conflict = true
  draft.refreshReview?.()
  file.disk = next.disk
  $('disk').textContent = next.disk
  $('conflict').hidden = false
  $('conflict').open = true
  $('save').disabled = true
  workspaceHost.fileUpdated()
  return true
}
async function openDocument(action: string, args?: object) {
  if (switching) return
  switching = true
  $('Writing').inert = true
  try {
    if (action !== 'copyMarkdown') await flushDraft()
    const opened = await call(action, args) as OpenFile | undefined
    if (!opened?.name) return
    if (action === 'copyMarkdown') {
      $('saved').textContent = 'Copy saved as ' + opened.name
      return
    }
    file = opened
    file.crlf = file.original.includes('\r\n')
    file.raw = file.original
    file.original = anchorDocument(file.raw)
    clearReview()
    passage = file.review?.passage
    draft.open(file)
    const archive = $('detachedNotes')
    if (archive) {
      $('unsentNotes').open = false
      $('unsentNotes').hidden = true
      $('unsentList').replaceChildren()
      const detached = file.review?.annotations?.filter(t => t.detached && t.status === 'open') ?? []
      archive.hidden = !detached.length
      archive.open = false
      $('unplaced').replaceChildren()
      for (const item of detached) {
        const card = element($('unplaced'), 'div', '')
        element(card, 'strong', item.quote)
        for (const message of item.messages) element(card, 'p', message.text)
      }
    }
    $('saved').dataset.tone = ''
    $('comments').replaceChildren()
    $('versions').replaceChildren()
    setHistoryVisible(false)
    $('library').open = false
    versions = file.versions || []
    comments = file.review?.comments || []
    comments.forEach(renderComment)
    $('note').value = file.review?.note || ''
    $('checkpoint').textContent = ''
    $('conflict').hidden = !file.conflict
    $('disk').textContent = file.conflict ? file.disk : ''
    if (workspaceHost.fileUpdated) {
      $('conflict').open = false
      $('disk').hidden = true
      $('fullText').textContent = 'Full file'
      $('fullText').setAttribute('aria-expanded', 'false')
      workspaceHost.fileUpdated()
    }
    $('save').disabled = file.conflict || file.detached
    $('saveCopy').hidden = false
    $('saved').textContent = file.conflict ? (workspaceHost.fileUpdated ? '' : 'File changed. Compare both versions or save a copy.') :
      file.detached ? 'Recovered snapshot. Open the original to verify it before saving, or save a copy.' :
      draft.value !== file.original ? 'Recovered unsaved draft' : ''
    if (passage?.reply) showSuggestion()
    showSource()
    pane('Writing')
  } catch (error) {
    if (error instanceof Error && error.message === 'Session changed') throw error
    if (action === 'takeDiskMarkdown' && workspaceHost.fileUpdated) {
      const changed = await compareDisk().catch(() => false)
      $('saved').dataset.tone = 'error'
      $('saved').textContent = changed ? 'The file changed again. Review the latest version before continuing.' :
        'Could not use this version. Your draft is still open. Check storage or reopen the file.'
      return
    }
    throw Error('Could not open or create this document. Check permissions, storage and the file name.')
  } finally {
    switching = false
    $('Writing').inert = false
    workspaceHost.updateFileTools?.()
    if (file?.review?.annotations && file.review.annotations.length && passage?.reply) checkpoint()
    draft.focus()
  }
}
click('openFile', () => openDocument('openMarkdown'))
click('newFile', () => openDocument('newMarkdown'))
const diskContent = (text: string) => file.crlf ? text.replaceAll('\n', '\r\n') : text
click('saveCopy', () => openDocument('copyMarkdown', { id: file.id, content: diskContent(draft.value) }))
click('takeDisk', () => openDocument('takeDiskMarkdown', { id: file.id, disk: file.disk }))
click('save', async () => {
  if (!file || switching || file.conflict || file.detached || draft.value === file.original) return
  switching = true
  $('Writing').inert = true
  const content = draft.value
  const raw = diskContent(content)
  try {
    await flushDraft()
    const result = await call('saveMarkdown', { id: file.id, original: file.raw, content: raw })
    versions = result.versions
    file.original = content
    file.raw = raw
    $('saved').dataset.tone = 'success'
    $('saved').textContent = 'Saved'
    renderHistory()
  } catch (error) {
    if (error instanceof Error && error.message === 'Session changed') return
    const changed = await compareDisk().catch(() => false)
    $('saved').dataset.tone = 'error'
    $('saved').textContent = changed ? '' : 'Save unconfirmed. Open the file again to compare or save a new copy.'
  } finally {
    switching = false
    $('Writing').inert = false
    workspaceHost.updateFileTools?.()
  }
})
function setHistoryVisible(open: boolean) {
  $('versions').hidden = !open
  $('history').setAttribute('aria-expanded', String(open))
}
function renderHistory() {
  const box = $('versions')
  box.replaceChildren()
  if (workspaceHost.disclosure) {
    const header = element(box, 'div', '')
    header.className = 'line'
    element(header, 'strong', 'History')
    element(header, 'button', 'Done', () => {
      setHistoryVisible(false)
      draft.focus()
    }).className = 'secondary'
  }
  if (!versions.length) element(box, 'p', 'No earlier saves for this document.')
  for (const version of versions) {
    const row = element(box, 'details', '')
    const summary = element(row, 'summary', 'Before ' + version.time)
    workspaceHost.disclosure?.(summary)
    element(row, 'button', 'Restore as draft', () => {
      setHistoryVisible(false)
      showSource()
      draft.focus()
      draft.replace(0, draft.value.length, version.text)
    }).className = 'secondary'
    element(row, 'pre', version.text)
  }
}
click('history', () => {
  renderHistory()
  setHistoryVisible($('versions').hidden)
  if (workspaceHost.disclosure && !$('versions').hidden)
    $('versions').querySelector<HTMLElement>('summary, button')?.focus()
})
for (const command of ['undo', 'redo']) click(command, () => {
  showSource()
  draft.focus()
  draft.history(command)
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
      const node = element(reading, tag as keyof HTMLElementTagNameMap, '')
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
  workspaceHost.updateFileTools?.()
  if ($('conflict').open) workspaceHost.fileUpdated?.()
}
function selection() {
  const from = draft.selectionStart, to = draft.selectionEnd
  if (draft.hidden || from === to) throw Error('Select a passage in the source first.')
  return { from, to, quote: draft.value.slice(from, to), source: draft.value }
}
function focusPassage(saved: SelectionText) {
  const found = carryPassage(saved.source, saved, draft.value)
  if (found.status !== 'found') throw Error('The passage changed or is ambiguous. Select it again.')
  showSource()
  draft.focus()
  draft.setSelectionRange(found.span.from, found.span.to)
}
function discuss(revise: boolean) {
  if (!file) throw Error('Open a Markdown file first.')
  const selected = selection()
  const message = revise ? 'Suggest a revision for this passage in ' + file.name +
    '. Reply with only the replacement Markdown. Do not edit the file.\n\n' + selected.quote :
    'About this passage from ' + file.name + '\n\n' +
    selected.quote.split('\n').map(line => '> ' + line).join('\n') + '\n\n'
  const ready = workspaceHost.passage(message)
  clearReview()
  aside.classList.remove('expanded')
  if (revise) passage = { ...selected, id: crypto.randomUUID(), prompt: message.trim() }
  checkpoint()
  draft.refreshReview?.()
  writingDraft = true
  workspaceHost.updateFileTools?.()
  return ready
}
function reviewReply(run: LocalRun) {
  if (!passage || run.revisionId !== passage.id || run.prompt !== passage.prompt ||
      run.status !== 'completed' || !run.output) return
  if (switching || passage.reply === run.output) return
  passage.reply = run.output
  showSuggestion()
  checkpoint()
}
function showSuggestion() {
  if (!passage?.reply) return
  if (draft.suggest) {
    const found = carryPassage(passage.source, passage, draft.value)
    if (found.status === 'found') {
      if (draft.suggest({ ...passage, reply:passage.reply }, found.span)) return
    }
  }
  // Unanchored edits are for comparison only, including keyboard activation.
  $('replace').hidden = $('replace').disabled = !!draft.suggest
  if (draft.suggest) $('reviewError').textContent = 'The passage changed or is ambiguous. Select it again to request a new edit.'
  $('before').textContent = passage.quote
  $('after').textContent = passage.reply
  $('suggestion').hidden = false
}
click('discuss', () => discuss(false))
click('suggest', () => discuss(true))
click('reject', () => {
  if (passage?.id) draft.reject?.(passage.id)
  clearReview()
  checkpoint()
  showSource()
  draft.focus({ preventScroll: true })
})
click('replace', () => {
  if (draft.suggest || !passage?.reply) return
  focusPassage(passage)
  draft.replace(draft.selectionStart, draft.selectionEnd, passage.reply)
  clearReview()
  checkpoint()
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
function renderComment(saved: CommentNote) {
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
