const origin = 'https://app.nuanced.dev'
const base = origin + '/api/mew/v1'
const repository = /^https:\/\/github\.com\/[\w-]+\/[\w.-]+$/
function validRepository(url) {
  return typeof url === 'string' && repository.test(url) && !/\/\.{1,2}$/.test(url)
}
function pathFor(id) {
  if (typeof id !== 'string' || !/^[\w:-][\w.:-]*$/.test(id)) throw Error()
  return '/runs/' + encodeURIComponent(id)
}

function cloud(store, open, transport = fetch) {
  let session = store.read()
  let pairing
  let posting = false
  function save(value) {
    store.write(value)
    session = value
  }
  async function request(path, body, owner = null) {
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
      const error = Error()
      error.status = response.status
      // An older host can return a non-JSON 404, including an empty response.
      // A JSON 404 from the sessions API still means access is unavailable.
      if (path === '/sessions' && response.status === 404 &&
          !/[/+]json$/i.test(response.headers?.get?.('content-type')?.split(';')[0].trim() || '')) error.unsupported = true
      if (owner && store.revoke && !error.unsupported && [401,403,404].includes(response.status)) {
        let detail
        try { detail = (await response.json()).error } catch {}
        if (session?.token !== owner.token) throw Error()
        if (response.status === 401 && ['Session is invalid.', 'Pair Mew to continue.'].includes(detail)) store.revoke()
        else if (path === '/sessions' && body.projectId &&
            ((response.status === 404 && detail === 'Session unavailable.') ||
             (response.status === 403 && detail === 'Permission denied.'))) {
          const { projectId, sessionId, op } = body
          if (op === 'list' && response.status === 404) store.revoke(projectId)
          else if (sessionId && [403,404].includes(response.status) &&
              (op === 'read' || (op === 'project' && body.request?.task === 'recover'))) {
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
    return data
  }
  function state() {
    return { connected: !!session, pending: session?.pending, history: session?.history ?? [] }
  }
  return async function invoke(action, args = {}) {
    const owner = session
    switch (action) {
      case 'state': return state()
      case 'logout':
        pairing = undefined
        save(null)
        return state()
      case 'pair': {
        if (owner) throw Error()
        const attempt = pairing = {}
        const { code, verificationUrl, pollToken } = await request('/pair/start', {})
        const url = new URL(verificationUrl)
        if (attempt !== pairing || url.origin !== origin || url.username || url.password ||
            !code || !pollToken) throw Error()
        attempt.pollToken = pollToken
        await open(url.href)
        return { code }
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
        if (args.body.op === 'discoverProjects') {
          const { projects } = await request('/api/canvas/projects', { op:'list' }, owner)
          return { projects: projects.map(({ id, name, role, source }) => ({ id, name:name || source.ref, role })) }
        }
        if (args.body.op === 'discoverMembers') {
          const { roster, you } = await request('/api/canvas/sharing',
            { op:'project-status', projectId:args.body.projectId }, owner)
          return { members: roster.filter(m => m.id !== you).map(({ id, name, githubLogin }) =>
            ({ id, name:githubLogin ? '@' + githubLogin : name })) }
        }
        return request('/sessions', args.body, owner)
      }
      case 'list': return (await request('/runs', undefined, owner)).runs
      case 'get': return request(pathFor(args.id), undefined, owner)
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
          pathFor(id)
          save({ ...owner, pending: undefined, history: [...owner.history, { id, project, prompt, at: Date.now() }] })
          return { id }
        } finally { posting = false }
      }
      default: throw Error()
    }
  }
}
module.exports = { cloud, validRepository }
