function anchorDocument(source) {
  return source.replaceAll('\r\n', '\n')
}

// Equal text at the old offset can belong to a different occurrence after an edit.
function carryPassage(source, { from, to, quote }, draftText) {
  const original = anchorDocument(source)
  const current = anchorDocument(draftText)
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from >= to || to > original.length)
    return { status: 'missing' }
  const selected = original.slice(from, to)
  if (quote !== undefined && quote !== selected) return { status: 'missing' }
  if (original === current) return { status: 'found', span: { from, to } }
  const start = current.indexOf(selected)
  if (start < 0) return { status: 'missing' }
  if (original.indexOf(selected) !== original.lastIndexOf(selected) || start !== current.lastIndexOf(selected))
    return { status: 'ambiguous' }
  return { status: 'found', span: { from: start, to: start + selected.length } }
}

// Availability and application use the same proof. Offsets are UTF-16 in
// the LF document, including when the file on disk uses CRLF.
function reviewUnavailable(file, passage, owner, { threadId, editId, range, content, replacement }) {
  const thread = file?.review?.annotations?.find(t => t.id === threadId)
  const edit = pendingEdit(thread)
  if (!file || file.id !== owner || !passage?.reply || passage.id !== threadId || passage.reply !== replacement ||
      thread?.status !== 'open' || thread.detached || !edit || (editId !== undefined && edit.id !== editId) ||
      edit.find !== passage.quote || edit.replace !== replacement)
    return 'This suggestion is no longer current. Request another edit.'
  if (file.conflict) return 'Compare the file on disk before applying this suggestion.'
  const span = carryPassage(passage.source, passage, content).span
  if (!span || span.from !== range.from || span.to !== range.to)
    return 'Passage changed. Undo or reject this edit.'
}

function pendingEdit(thread) {
  return thread?.messages.findLast(message => message.edit?.status === 'pending')?.edit
}

// Drafts belong to a specific open-file capability. The durable key survives
// reopening, but a callback retained by the previous editor cannot write to it.
function documentDrafts(document, current, save) {
  const snapshots = new WeakMap()
  function identify(target) {
    const content = current()
    if (content === undefined || target.fileId !== document.key) return
    const { kind, fileId } = target
    if (kind === 'reply') {
      const { threadId, editId } = target
      const thread = document.review?.annotations?.find(t => t.id === threadId)
      if (!thread || thread.status !== 'open' || thread.detached || pendingEdit(thread)?.id !== editId) return
      return { kind, fileId, threadId, editId }
    }
    if (kind !== 'comment') return
    const source = snapshots.get(target) ?? content
    const { from, to, quote } = target.passage
    if (!quote || !carryPassage(source, target.passage, source).span) return
    snapshots.set(target, source)
    return { kind, fileId, source, passage: { from, to, quote } }
  }
  function matches(note, key) {
    if (note.kind !== key.kind || note.fileId !== key.fileId) return false
    if (key.kind === 'reply') return note.threadId === key.threadId && note.editId === key.editId
    return note.source === key.source && note.passage.from === key.passage.from &&
      note.passage.to === key.passage.to && note.passage.quote === key.passage.quote
  }
  function notes() { return document.review?.noteDrafts ?? [] }
  return {
    read(target) {
      const key = identify(target)
      return key && notes().find(note => matches(note, key))?.text
    },
    write(target, text) {
      const key = identify(target)
      if (!key) throw Error('This comment is no longer active.')
      const next = notes().filter(note => !matches(note, key))
      if (text) next.push({ ...key, text })
      save(next)
    },
    // Persist the posted message and remove exactly its draft in one write.
    afterPost(target, message) {
      const key = identify(target)
      if (!key) throw Error('This comment is no longer active.')
      return notes().filter(note => !matches(note, key) || note.text.trim() !== message)
    }
  }
}
