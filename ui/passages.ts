function anchorDocument(source: string) {
  return source.replaceAll('\r\n', '\n')
}

// Equal text at the old offset can belong to a different occurrence after an edit.
function carryPassage(source: string, { from, to, quote }: Span & {quote?:string}, draftText: string): {status:'found',span:Span} | {status:'missing'|'ambiguous',span?:never} {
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
function reviewUnavailable(file: OpenFile | undefined, passage: Passage | undefined, owner: string, { threadId, editId, range, content, replacement }: Candidate) {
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

function pendingEdit(thread?: Annotation) {
  return thread?.messages.findLast(message => message.edit?.status === 'pending')?.edit
}

// Drafts belong to a specific open-file capability. The durable key survives
// reopening, but a callback retained by the previous editor cannot write to it.
function documentDrafts(document: OpenFile, current: () => string | undefined, save: (notes: NoteDraft[]) => void) {
  const snapshots = new WeakMap<NoteTarget,string>()
  function identify(target: NoteTarget): NoteKey | undefined {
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
  function matches(note: NoteDraft, key: NoteKey) {
    if (note.kind !== key.kind || note.fileId !== key.fileId) return false
    if (key.kind === 'reply') return note.kind === 'reply' && note.threadId === key.threadId && note.editId === key.editId
    return note.kind === 'comment' && note.source === key.source && note.passage.from === key.passage.from &&
      note.passage.to === key.passage.to && note.passage.quote === key.passage.quote
  }
  function notes() { return document.review?.noteDrafts ?? [] }
  return {
    read(target: NoteTarget) {
      const key = identify(target)
      return key && notes().find(note => matches(note, key))?.text
    },
    write(target: NoteTarget, text: string) {
      const key = identify(target)
      if (!key) throw Error('This comment is no longer active.')
      const next = notes().filter(note => !matches(note, key))
      if (text) next.push({ ...key, text })
      save(next)
    },
    // Persist the posted message and remove exactly its draft in one write.
    afterPost(target: NoteTarget, message: string) {
      const key = identify(target)
      if (!key) throw Error('This comment is no longer active.')
      return notes().filter(note => !matches(note, key) || note.text.trim() !== message)
    }
  }
}
