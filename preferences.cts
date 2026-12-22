// Preserve drafts across cloud state writes. A retry only clears its own unchanged draft.
type Draft = [key: string, text: string, project: string | null, id: string]
type Account = import('./cloud.cts').Account
export type Profile = Account & {
  composerDrafts?: Draft[]
  preferences?: Record<string, string>
  sendingDraft?: string
  sessionCache?: Record<string, unknown>
}
interface Store {
  read(): Profile | null
  write(value: Profile): void
}
function advance(previous: Profile | null, session: Account) {
  if (!previous || previous.token !== session.token) return {}
  let { composerDrafts = [], sendingDraft, preferences } = previous
  if (session.pending && !previous.pending) {
    const matches = composerDrafts.filter(
      ([, text, project]) => project === session.pending?.project && text.trim() === session.pending?.prompt
    )
    sendingDraft = matches.length === 1 ? matches[0][3] : undefined
  }
  if (!session.pending) {
    const request = previous.pending
    const last = session.history.at(-1)
    if (
      request &&
      sendingDraft &&
      session.history.length === previous.history.length + 1 &&
      last?.project === request.project &&
      last.prompt === request.prompt
    ) {
      composerDrafts = composerDrafts.filter(
        ([, text, project, id]) =>
          !(id === sendingDraft && project === request.project && text.trim() === request.prompt)
      )
    }
    sendingDraft = undefined
  }
  return { composerDrafts, sendingDraft, preferences, sessionCache: previous.sessionCache }
}
// A renderer may still have a save in flight when access is revoked.
// Writers are process-local, bound to the current profile and never persisted.
const writers = new WeakMap<Store, Map<string, {token: string, writer: string}>>()
function revoke(store: Store, project?: string, room?: string) {
  const session = store.read()
  if (!session) return
  const matches = (key: string) => !project || (room ? key === project + ':' + room : key.startsWith(project + ':'))
  const active = writers.get(store)
  if (active) for (const key of active.keys()) if (matches(key)) active.delete(key)
  const cache = { ...session.sessionCache }
  for (const key of Object.keys(cache)) if (matches(key)) delete cache[key]
  const preferences = { ...session.preferences }
  if (preferences.sharedProject && matches(preferences.sharedProject)) preferences.sharedProject = ''
  store.write({ ...session, preferences, sessionCache:cache })
}
function composer(store: Store, action: string, args: Record<string, unknown> = {}) {
  const session = store.read()
  if (!session) throw Error('Sign in first')
  if (action === 'sessionCache' || action === 'saveSessionCache') {
    const { key, value } = args
    if (typeof key !== 'string' || !/^[a-f0-9-]{36}:[a-f0-9-]{36}$/.test(key)) throw Error()
    const cache = { ...session.sessionCache }
    if (!writers.has(store)) writers.set(store, new Map())
    const active = writers.get(store)!
    if (action === 'sessionCache') {
      if (typeof args.writer === 'string' && args.writer) active.set(key, { token:session.token, writer:args.writer })
      return cache[key] ?? null
    }
    if (args.discard && value === null) active.delete(key)
    else {
      const current = active.get(key)
      if (!current || current.token !== session.token || current.writer !== args.writer) throw Error('Draft closed')
    }
    if (value === null) delete cache[key]
    else cache[key] = value
    if (Buffer.byteLength(JSON.stringify(cache)) > 2000000) throw Error('Draft storage full')
    store.write({ ...session, sessionCache:cache })
    return true
  }
  if (action === 'preferences') return session.preferences ?? {}
  if (action === 'preference') {
    const { key, value } = args
    if (typeof key !== 'string' || typeof value !== 'string') throw Error()
    if (key === 'sharedProject') {
      if (value && !/^[a-f0-9-]{36}:[a-f0-9-]{36}$/.test(value)) throw Error()
    } else if (key === 'size') {
      if (!['Default', 'Compact', 'Large'].includes(value)) throw Error()
    } else if (/^speed\.(home|[a-f0-9-]{36})$/.test(key)) {
      if (!['flex', 'fast', 'ultrafast'].includes(value)) throw Error()
    } else if (key === 'model') {
      if (!/^[\w.-]{0,200}$/.test(value)) throw Error()
    } else if (
      !/^reasoning\.[\w.-]{1,200}$/.test(key) ||
      !['none', 'minimal', 'low', 'medium', 'high', 'xhigh'].includes(value)
    )
      throw Error()
    const preferences = { ...session.preferences, [key]: value }
    // The local model is global. Changing it must retire incompatible choices
    // even in inactive threads, so switching back cannot revive a paid tier.
    if (key === 'model') {
      for (const [name, tier] of Object.entries(preferences)) {
        if (name.startsWith('speed.') && (args.supportsFast !== true ||
            (tier === 'ultrafast' && args.supportsUltrafast !== true))) delete preferences[name]
      }
    }
    if (key.startsWith('speed.') && value === 'flex') delete preferences[key]
    if (Object.keys(preferences).length > 250) throw Error('Preference storage full')
    store.write({ ...session, preferences })
    return preferences
  }
  if (action === 'composerDrafts') return session.composerDrafts ?? []
  const entries = action === 'saveComposerDrafts' ? args.entries : [args.entry]
  if (!Array.isArray(entries) || entries.length > 250) throw Error('Too many drafts')
  const next = new Map(
    (action === 'saveComposerDrafts' ? [] : (session.composerDrafts ?? [])).map(entry => [entry[0], entry])
  )
  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length !== 4) throw Error()
    const [key, text, project, id] = entry
    if (typeof key !== 'string' || !key || key.length > 4096 || typeof text !== 'string' || text.length > 200000)
      throw Error()
    if (project !== null && !require('./cloud.cjs').validRepository(project)) throw Error('Unknown destination')
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw Error('Missing draft ID')
    if (
      text &&
      !session.sendingDraft &&
      session.pending &&
      args.restore === session.pending.requestId &&
      project === session.pending.project &&
      text.trim() === session.pending.prompt
    )
      session.sendingDraft = id
    if (text) next.set(key, [key, text, project, id])
    else next.delete(key)
  }
  const composerDrafts = [...next.values()]
  if (next.size > 250 || Buffer.byteLength(JSON.stringify(composerDrafts)) > 2000000)
    throw Error('Draft storage full')
  store.write({ ...session, composerDrafts })
}
module.exports = { advance, composer, revoke }
export type Preferences = { advance: typeof advance, composer: typeof composer, revoke: typeof revoke }
