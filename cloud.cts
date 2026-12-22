type Fields = Record<string, unknown>
type Pending = { project: string, prompt: string, requestId: string }
export type Account = { token: string, pending?: Pending, history: { id: string, project?: string, prompt?: string, at?: number }[] }
interface Store {
  read(): Account | null
  write(session: Account | null): void
  revoke?(project?: string, session?: string): void
}
function fields(value: unknown): Fields {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Expected an object')
  return value as Fields
}
function rows(value: unknown): Fields[] {
  if (!Array.isArray(value)) throw Error('Expected a list')
  return value.map(fields)
}
function label(value: unknown) {
  if (typeof value !== 'string' || !value) throw Error('Expected a nonempty string')
  return value
}
const origin = 'https://app.nuanced.dev'
const base = origin + '/api/mew/v1'
const repository = /^https:\/\/github\.com\/[\w-]+\/[\w.-]+$/
function validRepository(url: unknown): url is string {
  return typeof url === 'string' && repository.test(url) && !/\/\.{1,2}$/.test(url)
}
function pathFor(id: unknown) {
  if (typeof id !== 'string' || !/^[\w:-][\w.:-]*$/.test(id)) throw Error()
  return '/runs/' + encodeURIComponent(id)
}

function runFields(value: Fields) {
  for (const key of ['status', 'project', 'prompt'])
    if (value[key] !== undefined && typeof value[key] !== 'string') throw Error('Invalid run field')
  if (value.id !== undefined) pathFor(value.id)
  if (value.events !== undefined) {
    for (const event of rows(value.events)) {
      if (!Number.isSafeInteger(event.seq) || (event.text !== undefined && typeof event.text !== 'string') ||
          (event.type !== undefined && typeof event.type !== 'string')) throw Error('Invalid run event')
    }
  }
  return value
}

function cloud(store: Store, open: ((url: string) => void) | null,
    transport: (url: string, options: RequestInit) => Promise<Response> = fetch) {
  let session = store.read()
  type Pairing = { pollToken?: string, url?: string }
  let pairing: Pairing | undefined
  let posting = false
  function save(value: Account | null) {
    store.write(value)
    session = value
  }
  async function request(path: string, body?: Fields, owner: Account | null = null): Promise<Fields> {
    const response = await transport(path.startsWith("/api/canvas/") ? origin + path : base + path, {
      method: body ? 'POST' : 'GET', redirect: 'error',
      signal: AbortSignal.timeout(20000),
      headers: {
        ...(body && { 'Content-Type': 'application/json' }),
        ...(owner && { Authorization: 'Bearer ' + owner.token })
      },
      body: body && JSON.stringify(body)
    })
    if (owner && session?.token !== owner.token) throw Error()
    if (!response.ok) {
      const error: Error & {status?: number, unsupported?: boolean} = Error()
      error.status = response.status
      // An older host can return a non-JSON 404, including an empty response.
      // A JSON 404 from the sessions API still means access is unavailable.
      if (path === '/sessions' && response.status === 404 &&
          !/[/+]json$/i.test(response.headers?.get?.('content-type')?.split(';')[0].trim() || '')) error.unsupported = true
      if (owner && store.revoke && !error.unsupported && [401,403,404].includes(response.status)) {
        let detail: unknown
        try { detail = fields(await response.json()).error } catch {}
        if (session?.token !== owner.token) throw Error()
        if (response.status === 401 && typeof detail === 'string' && ['Session is invalid.', 'Pair Mew to continue.'].includes(detail)) store.revoke()
        else if (path === '/sessions' && typeof body?.projectId === 'string' && body.projectId &&
            ((response.status === 404 && detail === 'Session unavailable.') ||
             (response.status === 403 && detail === 'Permission denied.'))) {
          const { projectId, sessionId, op } = body
          if (op === 'list' && response.status === 404) store.revoke(projectId)
          else if (typeof sessionId === 'string' && sessionId && [403,404].includes(response.status) &&
              (op === 'read' || (op === 'project' && body.request && fields(body.request).task === 'recover'))) {
            store.revoke(projectId, sessionId)
            // Room denial alone cannot establish loss of the entire project.
            await request('/sessions', { op:'list', projectId }, owner).catch(() => {})
          }
        }
      }
      throw error
    }
    const data = response.status === 204 ? {} : await response.json()
    if (owner && session?.token !== owner.token) throw Error()
    return fields(data)
  }
  function state() {
    return { connected: !!session, pending: session?.pending, history: session?.history ?? [] }
  }
  function invoke(action: 'start', args: {project: string, prompt: string}): Promise<{id: string}>
  function invoke(action: 'state'): Promise<ReturnType<typeof state>>
  function invoke(action: string, args?: Fields): Promise<unknown>
  async function invoke(action: string, args: Fields = {}) {
    const owner = session
    switch (action) {
      case 'state': return state()
      case 'logout':
        pairing = undefined
        save(null)
        return state()
      case 'pair': {
        if (owner) throw Error()
        const attempt: Pairing = pairing = {}
        const { code, verificationUrl, pollToken } = await request('/pair/start', {})
        const url = new URL(label(verificationUrl))
        const path = decodeURIComponent(url.pathname)
        const deviceCode = label(code)
        const token = label(pollToken)
        if (attempt !== pairing || url.origin !== origin || url.username || url.password ||
            url.search || url.hash || !open || !deviceCode.trim() || !token.trim() ||
            path.includes(deviceCode) || path.includes(token)) throw Error()
        attempt.pollToken = token
        attempt.url = url.href
        return { code }
      }
      case 'openPairing': {
        if (!pairing?.url || !open || owner) throw Error()
        await open(pairing.url)
        return
      }
      case 'poll': {
        const attempt = pairing
        if (!attempt?.pollToken || owner) throw Error()
        const data = await request('/pair/poll', { pollToken: attempt.pollToken })
        if (attempt !== pairing) throw Error()
        if (data.status === 'pending') return state()
        if (data.status !== 'ready' || typeof data.token !== 'string' || !data.token) throw Error()
        save({ token: data.token, history: [] })
        pairing = undefined
        return state()
      }
    }
    if (!owner) throw Error()
    switch (action) {
      case 'session': {
        const body = fields(args.body)
        if (body.op === 'discoverProjects') {
          const { projects } = await request('/api/canvas/projects', { op:'list' }, owner)
          return { projects: rows(projects).map(({ id, name, role, source }) => ({ id:label(id), name:label(name || fields(source).ref), role:label(role) })) }
        }
        if (body.op === 'discoverMembers') {
          const { roster, you } = await request('/api/canvas/sharing',
            { op:'project-status', projectId:body.projectId }, owner)
          return { members: rows(roster).filter(m => m.id !== you).map(({ id, name, githubLogin }) =>
            ({ id:label(id), name:githubLogin ? '@' + label(githubLogin) : label(name) })) }
        }
        return request('/sessions', body, owner)
      }
      case 'list': return rows((await request('/runs', undefined, owner)).runs).map(row => {
        pathFor(row.id)
        return runFields(row)
      })
      case 'get': return runFields(await request(pathFor(args.id), undefined, owner))
      case 'cancel': return request(pathFor(args.id) + '/cancel', {}, owner)
      case 'discard':
        if (posting) throw Error()
        save({ ...owner, pending: undefined })
        return state()
      case 'start': {
        if (posting) throw Error()
        const { project, prompt } = args
        if (!validRepository(project) ||
            typeof prompt !== 'string' || !prompt.trim()) throw Error()
        const pending = owner.pending ?? { project, prompt, requestId: crypto.randomUUID() }
        if (pending.project !== project || pending.prompt !== prompt) throw Error()
        posting = true
        try {
          save({ ...owner, pending })
          const { id } = await request('/runs', pending, owner)
          if (typeof id !== 'string') throw Error()
          pathFor(id)
          save({ ...owner, pending: undefined, history: [...owner.history, { id, project, prompt, at: Date.now() }] })
          return { id }
        } finally { posting = false }
      }
      default: throw Error()
    }
  }
  return invoke
}
export type Cloud = typeof cloud
module.exports = { cloud, validRepository }
