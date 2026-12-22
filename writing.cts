const fs: typeof import('node:fs') = require('node:fs')
const path: typeof import('node:path') = require('node:path')

interface Review {
  comments: {quote: string, messages: string[]}[]
  annotations?: {id?: string, quote: string, messages: {text: string, edit?: {id: string}}[]}[]
  noteDrafts?: ({fileId: string, text: string} & (
    {kind: 'comment', source: string, passage: {from: number, to: number, quote: string}} |
    {kind: 'reply', threadId: string, editId?: string}
  ))[]
}
interface DocumentRecord {
  key: string
  target: string
  original: string
  draft: string
  updated: number
  versions: {text: string, time: string}[]
  review?: Review
}
type Disk = ReturnType<typeof inspect>
type Handle = {target: string, id: string, key: string} & ({detached: true} | ({detached: false} & Disk))
type Records = Record<string, DocumentRecord>
interface Storage {
  read(): Records
  write(records: Records, key: string): void
}
const filters = [{ name: 'Markdown', extensions: ['md', 'markdown'] }]
const normalize = (text: string) => text.replaceAll('\r\n', '\n')
function validate(text: unknown): asserts text is string {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 2000000) throw Error()
}
// Review drafts stay inside the existing private document record. A reply
// keeps its original thread and edit even after that review has closed.
function validateDrafts(value: unknown, fileId: string): asserts value is Review {
  if (!value || typeof value !== 'object') throw Error()
  const review = value as Review
  if (!Array.isArray(review.comments) || review.comments.some(c =>
    typeof c.quote !== 'string' || !Array.isArray(c.messages) || c.messages.some(m => typeof m !== 'string'))) throw Error()
  if (review.annotations !== undefined && (!Array.isArray(review.annotations) || review.annotations.some(t =>
    (t.id !== undefined && typeof t.id !== 'string') || !Array.isArray(t.messages)))) throw Error()
  if (review.noteDrafts === undefined) return
  if (!Array.isArray(review.noteDrafts)) throw Error()
  for (const draft of review.noteDrafts) {
    if (!draft || draft.fileId !== fileId || !draft.text) throw Error()
    validate(draft.text)
    if (draft.kind === 'comment') {
      validate(draft.source)
      const { from, to, quote } = draft.passage
      if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from >= to || to > draft.source.length ||
          draft.source.slice(from, to) !== quote) throw Error()
    } else if (draft.kind === 'reply') {
      const thread = review.annotations?.find(t => t.id === draft.threadId)
      if (!thread || typeof draft.threadId !== 'string' || !draft.threadId ||
          (draft.editId !== undefined && (typeof draft.editId !== 'string' || !draft.editId ||
          !thread.messages.some(m => m.edit?.id === draft.editId)))) throw Error()
    } else throw Error()
  }
}
function inspect(target: string, writable = false) {
  const stat = fs.lstatSync(target)
  if (!stat.isFile() || stat.size > 2000000) throw Error()
  const fd = fs.openSync(target, (writable ? fs.constants.O_RDWR : fs.constants.O_RDONLY) |
    fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
  try {
    const { dev, ino, size, nlink, mode, uid } = fs.fstatSync(fd)
    if (stat.dev !== dev || stat.ino !== ino || size > 2000000 ||
        (writable && (nlink !== 1 || uid !== process.getuid?.() || !(mode & 0o200)))) throw Error()
    const bytes = fs.readFileSync(fd)
    const original = bytes.toString()
    if (!bytes.equals(Buffer.from(original))) throw Error()
    return { dev, ino, original, mode }
  } finally { fs.closeSync(fd) }
}

function replace(file: Disk & {target:string}, content: string) {
  const verify = () => {
    const current = inspect(file.target, true)
    if (current.dev !== file.dev || current.ino !== file.ino || current.original !== file.original ||
        current.mode !== file.mode) throw Error()
  }
  verify()
  const temp = path.join(path.dirname(file.target), '.mew-' + crypto.randomUUID())
  const fd = fs.openSync(temp, 'wx', 0o600)
  try {
    try {
      fs.writeFileSync(fd, content)
      fs.fchmodSync(fd, file.mode & 0o777)
      fs.fsyncSync(fd)
    } finally { fs.closeSync(fd) }
    verify()
    fs.renameSync(temp, file.target)
  } catch (error) {
    fs.rmSync(temp, { force: true })
    throw error
  }
}

function writing(dialog: Electron.Dialog, storage?: Storage) {
  let file: Handle | undefined, records: Records | undefined, generation = 0
  function put(record: DocumentRecord) {
    const next = { ...records, [record.key]: record }
    storage?.write(next, record.key)
    records = next
  }
  function open(record: DocumentRecord, disk?: Disk) {
    const id = crypto.randomUUID()
    const handle = {target: record.target, key: record.key, id}
    file = disk ? { ...handle, ...disk, detached: false } : { ...handle, detached: true }
    const { original, draft, versions, review } = record
    return { id, key: record.key, name: path.basename(record.target), original, draft, versions, review,
      detached: !disk, conflict: !!disk && disk.original !== original, disk: disk?.original }
  }
  return async (action: string, args: Record<string, unknown> = {}) => {
    if (action === 'clear') { generation++; file = records = undefined; return }
    records ??= storage?.read() ?? {}
    if (action === 'searchMarkdown') {
      validate(args.query)
      const term = args.query.trim().toLowerCase()
      return Object.values(records).filter(r => [path.basename(r.target), r.draft,
        ...(r.review?.comments ?? []).flatMap(c => [c.quote, ...c.messages]),
        ...(r.review?.annotations ?? []).flatMap(t => [t.quote, ...t.messages.map(message => message.text)])]
        .some(s => s.toLowerCase().includes(term)))
        .sort((a, b) => b.updated - a.updated)
        .map(r => ({ key: r.key, name: r.target, dirty: normalize(r.original) !== r.draft }))
    }
    if (action === 'recoverMarkdown') {
      const record = Object.values(records).find(r => r.key === args.key)
      if (!record) throw Error()
      generation++
      return open(record)
    }
    if (['openMarkdown', 'newMarkdown', 'copyMarkdown'].includes(action)) {
      const attempt = ++generation
      const create = action !== 'openMarkdown'
      const copy = action === 'copyMarkdown'
      if (copy && (!file || file.id !== args.id)) throw Error()
      const choice = create ? await dialog.showSaveDialog({ title: 'Create a new Markdown file',
        defaultPath: 'Untitled.md', filters }) : await dialog.showOpenDialog({ properties: ['openFile'], filters })
      if (choice.canceled || generation !== attempt) return
      const target = 'filePath' in choice ? choice.filePath : choice.filePaths[0]
      if (!/\.(md|markdown)$/i.test(target)) throw Error()
      const cached = Object.values(records).find(r => r.target === target)
      if (create) {
        if (cached) throw Error()
        const text = copy ? args.content : ''
        validate(text)
        fs.writeFileSync(target, text, { flag: 'wx', mode: 0o600, flush: true })
      }
      if (copy) return { name: path.basename(target) }
      const disk = inspect(target)
      const record = cached ?? { key: crypto.randomUUID(), target, original: disk.original, draft: normalize(disk.original), versions: [] }
      const clean = !cached || normalize(cached.original) === cached.draft || normalize(disk.original) === cached.draft
      const next = { ...record, updated: Date.now() }
      if (clean) {
        next.original = disk.original
        next.draft = normalize(disk.original)
      }
      put(next)
      return open(next, disk)
    }
    if (!file || file.id !== args.id) throw Error()
    const record = records[file.key]
    if (action === 'draftMarkdown') {
      validate(args.draft)
      validateDrafts(args.review, file.key)
      put({ ...record, draft: args.draft, review: args.review, updated: Date.now() })
      return
    }
    if (action === 'compareMarkdown' && !file.detached) {
      // Bind the next "Use disk version" to exactly the bytes inspected here.
      const disk = inspect(file.target)
      if (disk.original === record.original) return { conflict: false }
      Object.assign(file, disk)
      return { conflict: true, disk: disk.original }
    }
    if (action === 'takeDiskMarkdown' && !file.detached) {
      const disk = inspect(file.target)
      if (disk.original !== file.original || disk.dev !== file.dev || disk.ino !== file.ino ||
          (args.disk !== undefined && args.disk !== disk.original)) throw Error()
      const versions = [{ text: record.draft, time: new Date().toLocaleString() }, ...record.versions].slice(0, 20)
      const next = { ...record, original: disk.original, draft: normalize(disk.original), versions }
      put(next)
      return open(next, disk)
    }
    if (action !== 'saveMarkdown' || file.detached || args.original !== record.original ||
        file.original !== record.original) throw Error()
    validate(args.content)
    const draft = normalize(args.content)
    const versions = [{ text: normalize(record.original), time: new Date().toLocaleString() },
      ...record.versions].slice(0, 20)
    // A crash after rename is recognized on reopen.
    put({ ...record, draft, updated: Date.now() })
    replace(file, args.content)
    Object.assign(file, inspect(file.target))
    if (file.original !== args.content) throw Error()
    put({ ...records[file.key], versions, original: args.content })
    return { versions }
  }
}
module.exports = { writing }
export type Writing = typeof writing
export type { Records }
