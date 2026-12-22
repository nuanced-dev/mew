// The same bundled view runs in the shared Mac host and the iOS sheet.
// Only explicit session commands cross the native bridge.
;(() => {
  const mobile = window.webkit?.messageHandlers?.sessions
  const dialog = document.createElement(mobile ? 'dialog' : 'section')
  dialog.id = 'sessions'
  dialog.setAttribute('aria-label', 'Shared sessions')
  dialog.innerHTML = `
    <header class="row">
      <button id="back">Sessions</button>
      <strong id="heading">Shared sessions</strong>
      <button id="reviewSource" title="Review shared run evidence">Review</button>
      <button class="push" id="leave">Done</button>
    </header>
    <div class="scroll" id="lobby">
      <h2>Open a shared project</h2>
      <div class="hint">Only messages sent here are shared. Home and drafts stay private.</div>
      <div id="lobbyStatus" role="status"></div>
      <button id="findProjects">Refresh projects</button>
      <div id="projectsList"></div>
      <strong id="projectName"></strong>
      <div id="rooms"></div>
      <form hidden id="create" class="row">
        <input required maxlength="160" id="titleField" placeholder="New session name" aria-label="New session name">
        <button>Create session</button>
      </form>
    </div>
    <details id="projectPane" class="people">
      <summary id="projectLine"></summary>
      <div id="projectNotes"></div>
      <button id="resumePoint">Check resume access</button>
      <div id="resumeResult" role="status"></div>
      <form id="record" class="row">
        <div class="segments" role="radiogroup" aria-label="Project update">
          <label><input type="radio" name="kind" value="decision" checked>Decision</label>
          <label><input type="radio" name="kind" value="goal">Goal</label>
        </div>
        <input required maxlength="2000" id="projectNote" placeholder="Share with the project" aria-label="Project update text">
        <button>Save to project</button>
      </form>
    </details>
    <div id="members" class="people">
      <details><summary id="names"></summary>
        <div id="roster"></div>
        <form id="invite" class="row">
          <div id="candidates" role="group" aria-label="Project members"></div>
          <div class="segments" role="radiogroup" aria-label="Session role">
            <label><input type="radio" name="role" value="member" checked>Member</label>
            <label><input type="radio" name="role" value="viewer">Viewer</label>
          </div>
          <button type="submit">Invite</button>
        </form>
      </details>
    </div>
    <div class="scroll" id="feed" role="log" aria-label="Conversation" tabindex="0"></div>
    <details id="proof" class="people" hidden>
      <summary id="effect" aria-live="polite"></summary>
      <div id="receipts" tabindex="0" aria-label="Worker receipts"></div>
    </details>
    <div id="status" role="status"></div>
    <div class="row">
      <button id="retrySession">Retry same request</button>
      <button id="keepSessionDraft" aria-describedby="recipientWarning" hidden>Stop retrying and keep draft</button>
      <button id="refreshSession">Reconnect</button>
    </div>
    <div id="compose" class="compose">
      <div id="running" class="row"></div>
      <details id="context"><summary>Includes up to 12 latest shared messages at send time</summary><div id="included"></div></details>
      <div id="recipientWarning" role="alert" tabindex="-1"></div>
      <div id="docsComposer"></div>
      <textarea rows="2" maxlength="16000" aria-label="Session message" placeholder="Message people"></textarea>
      <div class="row">
        <select aria-label="Send to" id="mode">
          <option value="message">People</option>
          <option value="invoke">Ask agent</option>
          <option value="steer">Steer agent</option>
          <option value="" hidden></option>
        </select>
        <select aria-label="Agent checkpoint" id="objective"></select>
        <button class="push send" id="send">Send</button>
      </div>
    </div>`
  if (mobile) document.body.append(dialog)
  else {
    dialog.hidden = true
    dialog.tabIndex = -1
    document.getElementById('homeView')!.after(dialog)
  }
  type Control<K> = K extends 'objective' | 'mode' ? HTMLSelectElement :
    K extends 'projectNote' | 'titleField' ? HTMLInputElement :
    K extends 'proof' | 'projectPane' ? HTMLDetailsElement :
    K extends 'send' | 'leave' | 'retrySession' | 'keepSessionDraft' | 'refreshSession' | 'reviewSource' ? HTMLButtonElement :
    K extends 'record' | 'invite' ? HTMLFormElement : HTMLElement
  const el = <K extends string>(id: K) => dialog.querySelector<Control<K>>('#' + id)!
  const kind = el('record').elements.namedItem('kind') as RadioNodeList
  const failure = (cause: unknown): SessionFailure => cause && typeof cause === 'object' ? cause : {}
  type Pending = {body: SessionBody, blocked?: boolean, done?: (result: {sessionId: string}) => void}
  const input = dialog.querySelector('textarea')!
  const mode = el('mode')
  // Without a matching empty option, changing availability can silently select
  // People on a restored, unaddressed draft. Only show real destinations.
  const choices = Array.from(mode.options).filter(option => option.value)
  let paint: (state: SessionDisplay) => void, memberId: string | null, currentPeople = new Set<string>()
  el('reviewSource').onclick = () => {
    if (online && room) window.runReview.open(scope(), project, reviewStates, events)
  }
  mode.hidden = true
  if (!mobile) {
    input.hidden = el('send').hidden = true
    window.addEventListener('DOMContentLoaded', () => {
      paint = MewUI.sessionComposer(el('docsComposer'), value => {
        if (!room || restoring || room.role === 'viewer' || pending || busy) return
        input.value = value
        input.dispatchEvent(new Event('input'))
      }, submit, chooseRecipient)
    })
  } else {
    // Keep restoration errors in view above the introduction at large iOS text sizes.
    el('lobby').prepend(el('lobbyStatus'))
    const targets = el('docsComposer')
    targets.className = 'recipients'
    targets.setAttribute('role','group')
    targets.setAttribute('aria-label','Send to')
    for (const choice of choices) button(targets, choice.text, () => chooseRecipient(choice.value))
    paint = state => {
      state.choices.forEach((choice,i) => {
        const target = targets.children[i] as HTMLButtonElement
        target.textContent = choice.label
        target.disabled = state.locked || !!choice.disabled
        target.setAttribute('aria-pressed',String(choice.value === state.mode))
      })
      fitDraft()
    }
    function fitDraft() {
      if (!input.clientWidth) return
      input.style.height = 'auto'
      input.style.height = input.scrollHeight + 2 + 'px'
    }
    // The recipient row tracks both available width and scaled text.
    new ResizeObserver(() => requestAnimationFrame(fitDraft)).observe(targets)
    const viewport = window.visualViewport
    viewport?.addEventListener('resize', () => { dialog.style.height = viewport.height + 'px' })
  }
  let projectId: string | undefined, room: SessionRoom | null = null, timer: number | undefined
  let busy = false, pending: Pending | null | undefined, running: string | null | undefined, execute = false, online = false, generation = 0
  let messages: SessionMessage[] = [], events: RunEvent[] = [], cursor = 0, reviewStates: RunState[] = []
  // A private draft is bound to one room and one destination. A refreshed
  // list must never implicitly select its first checkpoint for a saved draft.
  let recipient: Recipient | undefined, selection: DraftSelection | undefined
  let restoring: {previous: Element | null, saved?: SessionDraft} | undefined
  let destinations: ReturnType<typeof boundTargets> = []
  const field = () => mobile ? input : el('docsComposer').querySelector<HTMLTextAreaElement>('.composer-textarea')
  // Each recovered checkpoint carries its own server precondition. Duplicate
  // or legacy rows cannot safely identify a destination.
  function boundTargets(data?: SessionProject | null) {
    const rows = data?.history.filter(({record}) => record.kind === 'checkpoint' && record.command === 'mew-agent') || []
    const ids = new Set(), duplicates = new Set()
    for (const {record} of rows) {
      if (ids.has(record.checkpointId)) duplicates.add(record.checkpointId)
      ids.add(record.checkpointId)
    }
    return rows.filter(({record, expectedTarget}) => !duplicates.has(record.checkpointId) &&
      typeof expectedTarget === 'string' && expectedTarget.trim() && expectedTarget.length <= 256)
      .map(({record, expectedTarget}) => ({ ...record, expectedTarget }))
  }
  function chosen(value: string) {
    if (value === 'message') return { mode:value }
    if (!execute) return
    if (value === 'steer' && running) {
      const active = boundTargets(project).find(t => t.runId === running)
      if (active) return { mode:value, run:running, expectedTarget:active.expectedTarget }
    }
    if (value !== 'invoke') return
    const target = destinations.find(t => t.checkpointId === el('objective').value)
    if (target) return { mode:value, expectedTarget:target.expectedTarget, checkpointId:target.checkpointId, run:target.runId, pin:target.pin }
  }
  function stillSelected() {
    const target = chosen(mode.value)
    return target && recipient && target.mode === recipient.mode && target.run === recipient.run &&
      target.checkpointId === recipient.checkpointId && target.pin === recipient.pin && target.expectedTarget === recipient.expectedTarget
  }
  const agentRequest = (body?: SessionBody) => body?.op === 'invoke' || body?.op === 'steer'
  // An idempotency key protects a request that reached the service. It cannot
  // bind an undelivered request to the original run behind a checkpoint ID.
  function sameAgent(body: SessionBody, data?: SessionProject | null) {
    if (!room || room.role === 'viewer' || body.sessionId !== room.sessionId || body.projectId !== projectId ||
        body.op !== recipient?.mode || body.text !== input.value.trim() || !recipient.run) return false
    if (data?.projectId !== projectId || !recipient.expectedTarget) return false
    const point = boundTargets(data).find(t => t.runId === recipient?.run)
    if (!point || point.expectedTarget !== recipient.expectedTarget) return false
    if (body.op === 'steer') return body.run === recipient.run && body.run === running
    return body.expectedTarget === point.expectedTarget && body.checkpointId === recipient.checkpointId &&
      point.checkpointId === recipient.checkpointId && point.pin === recipient.pin
  }
  async function confirmAgent(body: SessionBody) {
    if (!online || !execute || !sameAgent(body, project)) return false
    const ids = scope()
    const [data, latest] = await Promise.all([
      recover(ids),
      api({ ...ids, op:'history', after:events.at(-1)?.seq || 0 })
    ])
    if (!latest.execute || !latest.credentials || latest.more || !sameAgent(body, data)) return false
    return body.op !== 'steer' || !latest.events.some(event => event.run === body.run &&
      ['cancelling','cancelled','completed','failed'].includes(event.kind))
  }
  function chooseRecipient(value: string) {
    if (!room || restoring || pending || busy || room.role === 'viewer') return
    const next = chosen(value)
    if (!next) return
    mode.value = value
    recipient = next
    if (input.value) keepDraft()
    controls()
  }
  const feed = el('feed')
  let following = true, measuredHeight: number | undefined
  feed.addEventListener('scroll', () => {
    if (feed.clientHeight === measuredHeight)
      following = feed.scrollHeight - feed.clientHeight - feed.scrollTop <= 1
  }, { passive:true })
  new ResizeObserver(() => {
    measuredHeight = feed.clientHeight
    if (following && measuredHeight) feed.scrollTop = feed.scrollHeight
  }).observe(feed)
  function clearEvidence() {
    reviewStates = []
    window.runReview?.clear()
    evidence([])
  }
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
  const scope = (): SessionScope => {
    if (!room || !projectId) throw Error('No active session')
    return { projectId, sessionId: room.sessionId }
  }
  type Replies = {
    read: {people: SessionPerson[], messages: SessionMessage[], cursor: number, more?: boolean}
    history: {execute: boolean, credentials: boolean, events: RunEvent[], more?: boolean}
    checkpoint: RunState
    list: {sessions: SessionRoom[]}
    projects: {projects: {projectId:string, name:string, role:string}[]}
    members: {members: SessionPerson[], you:string}
    discoverProjects: {projects: DirectoryEntry[]}
    discoverMembers: {members: DirectoryEntry[]}
    project: SessionProject & {checkpoint: ProjectRecord, repository:{files:string[]}}
  }
  function api<K extends keyof Replies>(body: SessionBody & {op: K}): Promise<Replies[K]>
  function api(body: SessionBody): Promise<{sessionId:string}>
  async function api(body: SessionBody): Promise<unknown> {
    const data = { body }
    const result = await (mobile ? mobile.postMessage(data) : window.mew('session', data))
    if (!result?.value || typeof result.value !== 'object' || Array.isArray(result.value)) throw Object.assign(Error(), { body, status: result?.status, unsupported: result?.unsupported })
    const value = result.value as Record<string, unknown>
    const lists: Record<string, string[]> = { read:['people','messages'], history:['events'], list:['sessions'],
      members:['members'], projects:['projects'], discoverMembers:['members'], discoverProjects:['projects'], checkpoint:['artifacts'] }
    for (const field of body.request?.task === 'recover' ? ['history'] : lists[body.op] ?? []) {
      const rows = value[field]
      if (!Array.isArray(rows) || rows.some(row => !row || typeof row !== 'object' || Array.isArray(row))) throw Error('Invalid session list')
    }
    if (body.op === 'history') {
      // Messaging-only hosts can omit the credential flag.
      if (value.credentials === undefined) value.credentials = false
      if (typeof value.execute !== 'boolean' || typeof value.credentials !== 'boolean')
        throw Error('Invalid session permissions')
      for (const event of value.events as Record<string,unknown>[]) {
        if (typeof event.kind !== 'string' || typeof event.run !== 'string' ||
            !Number.isSafeInteger(event.seq)) throw Error('Invalid run event')
      }
    }
    if (body.op === 'list') {
      for (const item of value.sessions as Record<string,unknown>[]) {
        if (typeof item.sessionId !== 'string' || !uuid.test(item.sessionId) || typeof item.title !== 'string' ||
            typeof item.role !== 'string' || !['owner','member','viewer'].includes(item.role) ||
            (item.accepted !== undefined && typeof item.accepted !== 'boolean')) throw Error('Invalid room')
      }
    }
    if (body.op === 'project' && body.request?.task === 'recover') {
      if (value.projectId !== body.projectId || !Number.isSafeInteger(value.revision)) throw Error('Invalid project')
      for (const {record} of value.history as Record<string,unknown>[]) {
        if (!record || typeof record !== 'object' || !('kind' in record) || typeof record.kind !== 'string')
          throw Error('Invalid project record')
        if (record.kind === 'checkpoint' && (!('checkpointId' in record) || typeof record.checkpointId !== 'string' ||
            !('runId' in record) || typeof record.runId !== 'string' || !('pin' in record) || typeof record.pin !== 'string'))
          throw Error('Invalid checkpoint')
      }
    }
    if (body.op === 'read' && !Number.isSafeInteger(value.cursor)) throw Error('Invalid session cursor')
    if (body.op === 'create' && typeof value.sessionId !== 'string') throw Error('Missing session ID')
    return value
  }
  // Prefer the Mew-scoped directory. Older servers may only support
  // discovery for desktop sessions. Never fall back on an access denial.
  function directory(op: 'projects'): Promise<Replies['discoverProjects']>
  function directory(op: 'members'): Promise<Replies['discoverMembers']>
  async function directory(op: 'projects' | 'members') {
    const scope = op === 'projects' ? {} : { projectId }
    try {
      if (op === 'projects') return { projects:(await api({ op, ...scope })).projects.map(p =>
        ({id:p.projectId, name:p.name, role:p.role})) }
      const data = await api({op, ...scope})
      return { members:data.members.filter(m => m.userId !== data.you).map(m =>
        ({id:m.userId, name:'@' + m.login})) }
    } catch (cause) {
      const error = failure(cause)
      if (error.status !== 400) throw error
      return api({op:op === 'projects' ? 'discoverProjects' : 'discoverMembers', ...scope})
    }
  }
  // Persist an account-scoped pointer only. Always recover content with current permissions.
  let pin = '', project: SessionProject | null | undefined, checkpoint: ProjectRecord | null | undefined, homeRead = 0
  function publish(summary: string) {
    if (mobile) return
    window.sharedSummary = summary
    const node = document.getElementById('pinnedSession')!
    node.hidden = !summary
    node.textContent = summary
    window.dispatchEvent(new Event('sharedProject'))
  }
  function remember(value: string) {
    if (pin === value) return
    pin = value
    homeRead++
    const saved = mobile ? mobile.postMessage({ pin }) :
      window.mew('preference', { key:'sharedProject', value:pin })
    saved.then(result => {
      if (result?.error) status('Could not remember this project on this device.')
    }).catch(() => status('Could not remember this project on this device.'))
  }
  async function recover(ids: SessionScope) {
    try {
      return await api({ ...ids, op:'project', request:{task:'recover'} })
    } catch (cause) {
      const error = failure(cause)
      if (error.status !== 400) throw error
    }
  }
  function summary(data: SessionProject) {
    const latest = (kind: string) => data.history.findLast(row => row.record.kind === kind)?.record
    const point = latest('checkpoint')
    const lines = [latest('goal')?.text || 'Shared project',
      latest('decision')?.text, point && 'Resume ' + point.command + ' · ' + point.pin.split('@').at(-1)!.slice(0,8)]
    return { point, lines:lines.filter((line): line is string => !!line) }
  }
  function projectInfo(data?: SessionProject) {
    project = data
    show('projectPane', data)
    if (!data) {
      checkpoint = null
      for (const id of ['projectLine','projectNotes','resumeResult']) el(id).textContent = ''
      el('resumeResult').removeAttribute('title')
      return publish('Shared sessions')
    }
    const { point, lines } = summary(data)
    if (checkpoint?.checkpointId !== point?.checkpointId || el('resumeResult').dataset.revision !== String(data.revision)) {
      el('resumeResult').textContent = ''
      el('resumeResult').removeAttribute('title')
      el('resumeResult').dataset.revision = String(data.revision)
    }
    checkpoint = point
    el('projectLine').textContent = lines[0]
    el('projectNotes').textContent = lines.slice(1).join('\n') || 'No decisions yet.'
    show('resumePoint', point)
    show('record', room?.role !== 'viewer')
    publish(lines.join(' · '))
  }
  el('resumePoint').onclick = async () => {
    if (!room || !checkpoint) return
    const selected = room, id = checkpoint.checkpointId
    el('resumeResult').textContent = 'Checking access…'
    try {
      const result = await api({ ...scope(), op:'project', request:{task:'resume', checkpointId:id} })
      if (room !== selected || checkpoint?.checkpointId !== id) return
      if (result.projectId !== projectId || result.revision !== project?.revision ||
          result.checkpoint.checkpointId !== id) {
        el('resumeResult').textContent = 'Project changed. Check the latest resume point again.'
        return
      }
      const [repo, revision] = result.checkpoint.pin.split('@')
      el('resumeResult').textContent = repo + ' @ ' + revision.slice(0, 12) + ' · ' +
        result.repository.files.join(', ') + '. No work started.'
      el('resumeResult').title = result.checkpoint.pin
      el('resumeResult').scrollIntoView({ block:'nearest' })
    } catch {
      if (room === selected) el('resumeResult').textContent = 'Resume unavailable. Check permissions or reconnect.'
    }
  }
  form('record', () => {
    const text = el('projectNote').value.trim()
    if (text && project) write({ op:'project', ...scope(), request:{ task:'append', revision:project.revision,
      entry:{ kind:kind.value, text }, requestId:requestId() } }, () => { el('projectNote').value = '' })
  })
  function show(id: string, visible: unknown) { el(id).hidden = !visible }
  function status(text: string) {
    el('status').textContent = room ? text : ''
    el('lobbyStatus').textContent = room ? '' : text
  }
  function controls(focus = false) {
    const locked = busy || !!pending
    for (const node of dialog.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement>('button,input,select')) if (!node.closest('#docsComposer')) node.disabled = locked
    ;(kind[1] as HTMLInputElement).disabled = locked || room?.role !== 'owner'
    el('leave').disabled = busy && !(mobile && restoring)
    el('leave').textContent = 'Done'
    const agent = agentRequest(pending?.body)
    if (pending && agent && online && !busy && (!execute || !sameAgent(pending.body, project))) pending.blocked = true
    const blocked = !!pending?.blocked
    const reconnect = agent && !online && !blocked
    el('retrySession').disabled = busy || blocked || reconnect
    show('retrySession', pending && !busy && !blocked && !reconnect)
    el('keepSessionDraft').disabled = busy || !blocked
    show('keepSessionDraft', blocked && !busy)
    if (reconnect && !busy) {
      el('refreshSession').disabled = false
      show('refreshSession', true)
    }
    show('back', room)
    show('reviewSource', room)
    el('reviewSource').disabled = busy || !online
    show('lobby', !room)
    show('members', room && online)
    show('projectPane', room && online && project)
    show('feed', room)
    show('compose', room && !restoring && room.role !== 'viewer')
    if (!online) for (const node of el('running').querySelectorAll('button')) node.disabled = true
    show('invite', room?.role === 'owner')
    el('invite').querySelector<HTMLButtonElement>('button[type=submit]')!.disabled = locked || !memberId
    el('heading').textContent = room?.title || 'Shared sessions'
    if (room) el('heading').title = room.title
    else el('heading').removeAttribute('title')
    mode.options[1].disabled = !execute || !el('objective').value
    mode.options[2].disabled = !chosen('steer')
    mode.options[1].textContent = running ? 'Queue agent' : 'Ask agent'
    if (online && !pending && recipient && !stillSelected() && mode.value) {
      mode.value = ''
      recipient = undefined
      if (input.value) keepDraft()
    }
    const needsChoice = !mode.value && room && room.role !== 'viewer'
    const warning = blocked ? 'The original run or checkpoint is unavailable. Check history before sending again.'
      : needsChoice ? 'Choose a recipient before sending.' : ''
    if (el('recipientWarning').textContent !== warning) el('recipientWarning').textContent = warning
    const invoking = mode.value === 'invoke' && !blocked && (!pending || stillSelected())
    show('objective', invoking)
    el('objective').parentElement!.classList.toggle('choosing',invoking)
    show('context', invoking)
    if (invoking) {
      el('included').textContent = messages.slice(-12).map(m => m.login + ' · ' + m.text).join('\n') || 'No shared discussion yet.'
    }
    input.readOnly = locked
    const verb = !mode.value || mode.value === 'message' ? 'Send' : mode.value === 'steer' ? 'Steer' : running ? 'Queue' : 'Invoke'
    el('send').textContent = '↑'
    el('send').setAttribute('aria-label', verb)
    input.placeholder = needsChoice ? 'Private draft' : mode.value === 'message' ? 'Message people' : verb + ' the cloud agent'
    el('send').disabled = locked || !!restoring || !online || !room || room.role === 'viewer' ||
      !input.value.trim() || !stillSelected()
    paint?.({
      session: room && cacheKey(), text:input.value, locked, focus, canSend:!el('send').disabled,
      mode:blocked ? '' : mode.value, placeholder:input.placeholder,
      choices:choices.map(o => ({ label:o.text, value:o.value, disabled:o.disabled }))
    })
  }
  function reset() {
    if (room && online) api({ ...scope(), op:'presence', online:false }).catch(() => {})
    clearTimeout(timer)
    generation++
    room = running = pending = project = checkpoint = null
    recipient = selection = restoring = undefined
    destinations = []
    following = true
    el('projectNote').value = ''
    clearEvidence()
    dialog.classList.remove('reviewing')
    if (mobile && el('RunReview')) el('RunReview').hidden = true
    if (!mobile && document.getElementById('RunReview')?.hidden === false) pane('')
    el('proof').open = false
    el('leave').textContent = 'Done'
    kind.value = 'decision'
    el('projectPane').open = false
    el('resumeResult').removeAttribute('title')
    el('members').querySelector('details')!.open = false
    for (const id of ['projectLine','projectNotes','resumeResult']) el(id).textContent = ''
    busy = execute = online = false
    messages = []
    events = []
    cursor = 0
    delete el('running').dataset.signature
    delete el('objective').dataset.ids
    el('objective').replaceChildren()
    mode.value = 'message'
    input.value = ''
    memberId = null
    el('candidates').replaceChildren()
    el('refreshSession').textContent = 'Reconnect'
    for (const id of ['feed','roster','running','names','rooms','included']) el(id).replaceChildren()
    show('refreshSession', false)
    show('create', false)
    status('')
    controls()
  }
  function clearDirectory() {
    projectId = projectRole = undefined
    el('projectsList').replaceChildren()
    el('projectName').textContent = el('titleField').value = ''
  }
  async function close() {
    if (busy && !(mobile && restoring)) return
    rememberSelection()
    if (mobile && room && !restoring) {
      const ticket = generation
      const saved = await saveDraft()
      if (ticket !== generation) return
      if (!saved) return status('Could not save the draft. Copy it before closing.')
    }
    reset()
    if (mobile) {
      const ticket = generation
      clearDirectory()
      show('findProjects', false)
      status('Closing shared sessions…')
      let closed
      try { closed = await mobile.postMessage({ close:true }) } catch {}
      if (ticket !== generation) return
      if (closed === true && dialog instanceof HTMLDialogElement) dialog.close()
      else {
        show('findProjects', true)
        status('Could not close shared sessions. Try Done again.')
      }
    } else {
      dialog.hidden = true
      dialog.removeAttribute('open')
      workspaceHost.focus()
    }
  }
  function button(parent: HTMLElement, label: string, action: () => void, style = '') {
    const node = document.createElement('button')
    node.type = 'button'
    node.textContent = label
    node.className = style
    node.onclick = action
    parent.append(node)
  }
  let evidenceKey: string | undefined
  function evidence(states: RunState[]) {
    const current = states.find(s => s.unresolved) || states.find(s => s.status === 'running') ||
      states.find(s => s.lastConfirmed) || states[0]
    show('proof', current)
    if (!current) {
      el('effect').textContent = el('receipts').textContent = ''
      evidenceKey = undefined
      return
    }
    const signature = JSON.stringify([states.map(({proof, ...state}) => state), events.at(-1)?.seq])
    if (signature === evidenceKey) return
    evidenceKey = signature
    el('proof').classList.toggle('uncertain', !!current.unresolved)
    el('effect').textContent = current.unresolved
      ? 'Step ' + current.unresolved.step + ' unconfirmed · Check effects before retrying'
      : 'Worker evidence · ' + (current.lastConfirmed ? 'Step ' + current.lastConfirmed + ' confirmed' : 'No step confirmed') + ' · ' + current.status
    el('receipts').replaceChildren()
    let earlier
    for (const state of [current, ...states.filter(s => s !== current)]) {
      if (!earlier && state !== current && !state.unresolved) {
        earlier = document.createElement('details')
        const summary = document.createElement('summary')
        summary.textContent = 'Other runs'
        earlier.append(summary)
        el('receipts').append(earlier)
      }
      const group = state === current || state.unresolved ? el('receipts') : earlier!
      const title = document.createElement('strong')
      title.textContent = 'Run ' + state.run.slice(0,8) + ' · ' + state.status
      const detail = document.createElement('div')
      detail.textContent = window.runReview.checkoutLabel(state.revision) +
        (state.lastConfirmed ? ' · Last confirmed step ' + state.lastConfirmed : ' · No step confirmed')
      group.append(title, detail)
      if (state.unresolved) {
        const warning = document.createElement('p')
        warning.textContent = 'Step ' + state.unresolved.step + ' may have changed files. No receipt confirms its effect. Do not replay it.'
        el('receipts').append(warning)
      }
      for (const item of state.artifacts) {
        const receipt = events.find(e => e.run === state.run && e.seq === item.seq &&
          e.kind === 'worker' && item.session === room?.sessionId && e.data.type === item.type)?.data
        if (!receipt || item.type !== 'output') continue
        const pre = document.createElement('pre')
        const stream = (key: string) => key + (receipt[key+'Truncated'] ? ' (truncated)' : '') +
          (receipt[key+'Redacted'] ? ' (redacted)' : '') +
          (typeof receipt[key] === 'string' && receipt[key+'Truncated'] === false &&
            receipt[key+'Redacted'] === false ? '' : ' · Full stream unavailable') + '\n' + (receipt[key] ?? 'Missing')
        pre.textContent = (receipt.reconciled ? 'Recovered receipt' : 'Receipt') + ' · Exit ' +
          (receipt.exitCode ?? 'unknown') + '\n' + stream('stdout') + '\n' + stream('stderr')
        group.append(pre)
      }
    }
    const note = document.createElement('p')
    note.textContent = 'These receipts do not establish a proof.'
    if (earlier) earlier.before(note)
    else el('receipts').append(note)
  }
  function render(people: SessionPerson[]) {
    currentPeople = new Set(people.map(p => p.userId))
    const names = new Map(people.map(p => [p.userId, p.login]))
    el('names').textContent = people.map(p => p.login).join(', ') +
      ' · ' + people.filter(p => p.online).length + ' online' + (room?.role === 'owner' ? ' · Invite' : '')
    el('roster').replaceChildren()
    for (const person of people) {
      const row = document.createElement('div')
      row.textContent = [person.login, person.role, person.online ? 'Online' : 'Away'].join(' · ')
      el('roster').append(row)
    }
    const log = el('feed')
    const bottom = following
    const runs = new Map<string, string>()
    const rows: {key:string, author:string, text:string, date:string, action?:string, agent?:boolean}[] = messages.map(m => ({ key: 'm'+m.cursor, author:m.login, text:m.text, date:m.sentAt }))
    for (const event of events) {
      const { kind, run, actor, data } = event
      const queued = runs.get(run) === 'queued'
      if (kind === 'invoke') runs.set(run, 'queued')
      if (['running','cancelling'].includes(kind)) runs.set(run, kind)
      if (['completed','failed','cancelled'].includes(kind)) runs.delete(run)
      const actions: Record<string,string> = { invoke:'Asked agent', steer:'Steering submitted', cancel:'Requested stop', chat:'', worker:'' }
      let action = actions[kind] ?? kind
      if (kind === 'cancel' && queued) action = 'Requested queue cancellation'
      if (kind === 'cancelled') action = queued ? 'Queued run cancelled' : 'Run cancelled'
      if (kind === 'grant' || kind === 'message') continue
      if (data.steersRequested > 0 && Number.isInteger(data.steersObserved))
        action += ' · Worker observed ' + data.steersObserved + ' of ' + data.steersRequested + ' steering requests'
      const text = data.type === 'result' ? 'Result received' : data.text || data.project || ''
      rows.push({ key:'e'+event.seq, author:actor ? names.get(actor) || 'Former member' : 'Agent',
        action, text, date:event.created, agent:!actor })
    }
    running = [...runs].find(([, state]) => state === 'running')?.[0]
    // One checkpoint authorizes one run. Never turn a repeat into another invocation.
    const used = new Set(events.filter(e => e.kind === 'invoke').map(e => e.run))
    const targets = boundTargets(project).filter(row => !used.has(row.runId))
    const select = el('objective')
    destinations = targets
    const ids = JSON.stringify(targets.map(t => [t.checkpointId,t.runId,t.pin]))
    if (select.dataset.ids !== ids) {
      const selected = recipient?.mode === 'invoke' ? recipient.checkpointId : select.value
      select.dataset.ids = ids
      select.replaceChildren(...targets.map(t =>
        new Option(t.pin.split('@')[0] + ' · ' + t.checkpointId.slice(0,8), t.checkpointId)))
      if (selected && targets.some(t => t.checkpointId === selected)) select.value = selected
    }
    const list = el('running')
    const signature = JSON.stringify([execute, ...runs])
    if (list.dataset.signature !== signature) {
      list.dataset.signature = signature
      list.replaceChildren()
      for (const [run, state] of runs) {
        const row = document.createElement('div')
        row.className = 'run-row'
        list.append(row)
        const label = document.createElement('small')
        label.textContent = 'Cloud agent · ' + state
        row.append(label)
        if (execute && state !== 'cancelling')
          button(row, state === 'queued' ? 'Cancel queued' : 'Stop', () =>
            write({ op:'cancel', ...scope(), run }), 'danger')
      }
    }
    const keys = new Set(rows.map(row => row.key))
    for (const child of [...(log.children as HTMLCollectionOf<HTMLElement>)]) if (!keys.has(child.dataset.key ?? "")) child.remove()
    rows.sort((a,b) => Date.parse(a.date) - Date.parse(b.date))
    rows.forEach((row,i) => {
      if ((log.children as HTMLCollectionOf<HTMLElement>)[i]?.dataset.key === row.key) return
      const existing = Array.from((log.children as HTMLCollectionOf<HTMLElement>)).find(child => child.dataset.key === row.key)
      if (existing) { log.insertBefore(existing, (log.children as HTMLCollectionOf<HTMLElement>)[i]); return }
      const article = document.createElement('article')
      article.dataset.key = row.key
      const author = document.createElement('strong')
      author.textContent = row.author
      if (row.agent) author.className = 'agent'
      const time = document.createElement('small')
      time.textContent = '  ' + [row.action, new Date(row.date).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})].filter(Boolean).join(' · ')
      article.append(author, time, document.createElement('br'), row.text)
      log.insertBefore(article, (log.children as HTMLCollectionOf<HTMLElement>)[i] || null)
    })
    return bottom
  }
  // A missing route is different from revoked project access. Keep the
  // encrypted outbox, hide shared content and retry only on an explicit open.
  let unavailable = false
  function unsupported(error: SessionFailure) {
    return error.unsupported || error.status === 405 || error.status === 501
  }
  // Native storage handles revocation even after the sheet is dismissed.
  // Drop the in-memory pointer only for a matching access check.
  function forgetDeniedPin({ status, body }: SessionFailure) {
    if (status === 401 || (body?.op === 'list' && status === 404 && pin.startsWith(body.projectId + ':')) ||
        ((body?.op === 'read' || (body?.op === 'project' && body.request?.task === 'recover')) &&
          pin === body.projectId + ':' + body.sessionId)) {
      pin = ''
      homeRead++
    }
  }
  function failed(error: SessionFailure) {
    clearEvidence()
    const missing = unsupported(error)
    if (missing || [401,403,404].includes(error.status ?? 0)) {
      unavailable = missing
      if (!missing) forgetDeniedPin(error)
      clearDirectory()
      show('findProjects', !missing)
      publish('')
      online = false
      reset()
      status(missing ? 'Shared sessions are unavailable on this server. Choose Done to return to Home.'
        : 'Access unavailable. Check your account or ask the project owner.')
      return
    }
    online = execute = false
    if (error.status === 400 || error.status === 409) {
      pending = null
      status('Request declined. Check the details before sending again.')
    } else {
      el('refreshSession').textContent = 'Reconnect'
      status(agentRequest(pending?.body) ? 'Delivery unconfirmed. Reconnect to verify the original destination.'
        : pending ? 'Delivery unconfirmed. Retry with the same request ID.' : 'Connection interrupted. Your draft is private.')
    }
    show('refreshSession', !pending)
  }
  async function refresh() {
    if (busy || !room) return
    const ticket = ++generation
    clearTimeout(timer)
    try {
      const ids = scope()
      const page = await api({ ...ids, op:'read', after:cursor })
      if (ticket !== generation) return

      const recovered = await recover(ids)
      if (ticket !== generation) return
      let more = page.more
      let states: RunState[] = []
      if (project?.revision !== recovered?.revision) {
        events = []
        el('feed').replaceChildren()
        clearEvidence()
      }
      try {
        const next = await api({ ...ids, op:'history', after:events.at(-1)?.seq || 0 })
        if (ticket !== generation) return
        execute = next.execute && next.credentials
        events.push(...next.events)
        more ||= next.more
        const seen = [...new Set(events.filter(e => e.kind === 'invoke').map(e => e.run))].reverse()
        const recent = seen.slice(0, 3)
        if (running && !recent.includes(running)) recent.push(running)
        states = (await Promise.all(recent.map(async run => {
          try {
            const state = await api({ ...ids, op:'checkpoint', run })
            return state.run === run && state.projectId === ids.projectId ? state : null
          } catch (cause) {
            const error = failure(cause)
            if (error.status !== 400) throw error
            return null
          }
        }))).filter(state => state !== null)
        if (ticket !== generation) return
      } catch (cause) {
        const error = failure(cause)
        if (ticket !== generation) return
        if (error.status !== 400) throw error
        execute = false
        events = []
      }
      messages.push(...page.messages)
      cursor = page.cursor
      online = true
      // Do not expose cached text, even briefly, until this room's access
      // check succeeds. Read failures must leave the private cache untouched.
      const initial = restoring
      if (initial) {
        restoring = undefined
        restoreDraft(initial.saved)
      }
      remember(projectId + ':' + room.sessionId)
      projectInfo(recovered)
      const follow = render(page.people)
      evidence(states)
      reviewStates = states
      window.runReview.update(ids, project, states, events)
      if (follow) el('feed').scrollTop = el('feed').scrollHeight
      const reconnecting = document.activeElement === el('refreshSession')
      show('refreshSession', false)
      controls(!!initial || reconnecting)
      if (initial || reconnecting) focusDraft(initial?.previous)
      status(pending?.blocked ? 'Delivery unconfirmed.' : pending ? 'Delivery unconfirmed. Retry the same request.' :
        room.role === 'viewer' ? 'View only' : !execute ? 'Agent unavailable · Messages go to people only' :
        project?.history.some(({record}) => record.kind === 'checkpoint' && record.command === 'mew-agent') &&
        !boundTargets(project).length ? 'Destination unavailable. This server cannot confirm agent runs.' : '')
      if (!document.hidden && Date.now() - lastSeen > 25000) {
        await api({ ...ids, op:'presence', online:true })
        if (ticket !== generation) return
        lastSeen = Date.now()
      }
      timer = setTimeout(refresh, more ? 0 : 3000)
    } catch (cause) {
      const e = failure(cause)
      if (ticket !== generation) return
      failed(e)
      if (room) timer = setTimeout(refresh, 5000)
      controls()
    }
  }
  // Persist the exact request before delivery. Restoring never sends it.
  const cacheKey = () => projectId + ':' + scope().sessionId
  let writer: string | undefined
  async function storeDraft(key: string, value: SessionDraft | null, discard = false) {
    try {
      const reply = await (mobile ? mobile.postMessage({ sessionCache:key, writer, discard, value:JSON.parse(JSON.stringify(value)) })
        : window.mew('saveSessionCache', { key, writer, discard, value }))
      return reply?.value === true
    } catch { return false }
  }
  function saveDraft() {
    if (!room || restoring || room.role === 'viewer') return Promise.resolve(true)
    const value = input.value || pending ? { draft:input.value, recipient, selection,
      body:pending?.body, blocked:!!pending?.blocked } : null
    return storeDraft(cacheKey(), value)
  }
  function keepDraft() {
    const selected = room
    saveDraft().then(ok => { if (!ok && room === selected) status('Draft not saved. Copy before closing.') })
  }
  function rememberSelection() {
    const box = field()
    if (!room || !input.value || box?.value !== input.value || pending || busy) return
    if (selection && selection[0] === box.selectionStart && selection[1] === box.selectionEnd &&
        selection[2] === box.selectionDirection) return
    selection = [box.selectionStart, box.selectionEnd, box.selectionDirection]
    keepDraft()
  }
  dialog.addEventListener('select', event => {
    if (event.target === field()) rememberSelection()
  }, true)
  function forget(key: string) {
    if (key) storeDraft(key, null, true).then(ok => {
      if (!ok) status('Could not clear the private session draft. Check secure storage or sign out.')
    })
  }
  let lastSeen = 0
  function validDraft(value: unknown): value is SessionDraft {
    if (!value || typeof value !== 'object') return false
    const { draft, body, recipient, selection } = value as Partial<SessionDraft>
    return typeof draft === 'string' && (!recipient || ['message','invoke','steer'].includes(recipient.mode)) &&
      (!selection || (Array.isArray(selection) && selection.length === 3 && Number.isInteger(selection[0]) &&
        Number.isInteger(selection[1]) && ['none','forward','backward'].includes(selection[2]))) &&
      (!body || (['message','invoke','steer','cancel','project','invite'].includes(body.op) &&
        body.projectId === projectId && body.sessionId === room?.sessionId &&
        (body.op === 'project' ? body.request?.task === 'append' : typeof body.requestId === 'string' && uuid.test(body.requestId))))
  }
  function restoreDraft(saved?: SessionDraft) {
    if (!room || !saved) return
    if (saved.body?.sessionId === room.sessionId && saved.body.projectId === projectId)
      pending = { body:saved.body, blocked:!!saved.blocked, done:() => {
        if (['message','steer','invoke'].includes(saved.body!.op)) clearMessage()
      } }
    input.value = saved?.draft || ''
    if (!input.value) return
    // Older caches stored only text. Require a choice in that case too.
    recipient = saved.recipient
    mode.value = recipient?.mode || ''
    selection = saved.selection
  }
  function focusDraft(previous?: Element | null) {
    const item = room
    if (!item || item.role === 'viewer' || (mobile && !selection)) return
    requestAnimationFrame(() => {
      const box = field()
      if (room !== item || !box || (document.activeElement !== previous &&
          document.activeElement !== document.body && document.activeElement !== box)) return
      box.focus({ preventScroll:true })
      if (selection && box.value === input.value) box.setSelectionRange(...selection)
    })
  }
  async function open(item: SessionRoom) {
    reset()
    room = item
    lastSeen = 0
    const key = cacheKey()
    if (room.role === 'viewer') forget(key)
    else {
      const ticket = generation
      restoring = { previous:document.activeElement }
      busy = true
      controls()
      let result
      try {
        writer = requestId()
        result = mobile ? await mobile.postMessage({ sessionCache:key, writer }) : await window.mew('sessionCache', { key, writer })
      } catch {}
      if (ticket !== generation) return
      busy = false
      if (!result || !Object.hasOwn(result,'value') || result.error) { reset(); status('Cannot read the private draft. Reopen this session.'); return }
      const saved = result.value
      if (saved != null) {
        if (!validDraft(saved)) { reset(); status('Cannot read the private draft. Reopen this session.'); return }
        restoring.saved = saved
      }
    }
    status('Connecting…')
    controls()
    refresh()
  }
  let projectRole: string | undefined
  async function discover(resume = false) {
    unavailable = false
    show('findProjects', true)
    reset()
    projectId = projectRole = undefined
    el('findProjects').textContent = 'Refresh projects'
    el('projectsList').replaceChildren()
    el('projectName').textContent = ''
    const ticket = generation
    status('Checking project access…')
    try {
      const { projects } = await directory('projects')
      if (ticket !== generation) return
      const [id,session] = pin.split(':')
      const available = projects.filter(p => uuid.test(p.id) && ['member','owner'].includes(p.role))
      const previous = available.find(p => p.id === id)
      if (pin && !previous) {
        publish('')
        // Discovery can be filtered. Check the project's own grant before pruning.
        try { await api({ op:'list', projectId:id }) }
        catch (cause) {
      const error = failure(cause)
          if (ticket !== generation) return
          if (error.status === 401) return failed(error)
          if (!unsupported(error) && error.status === 404) forgetDeniedPin(error)
        }
        if (ticket !== generation) return
      }
      status(available.length ? '' : 'No accessible projects. Join a shared project in Docs first.')
      function choose(item: DirectoryEntry, target?: string) {
        projectId = item.id
        projectRole = item.role
        el('projectsList').replaceChildren()
        el('projectName').textContent = item.name
        el('findProjects').textContent = available.length > 1 ? 'All projects' : 'Refresh projects'
        lookup(target)
      }
      if (resume && previous) return choose(previous,session)
      if (available.length === 1) return choose(available[0])
      for (const item of available) button(el('projectsList'),item.name + ' · ' + item.role, () => choose(item), 'entry')
    } catch (cause) {
      const e = failure(cause)
      if (ticket !== generation) return
      if (unsupported(e)) return failed(e)
      if ([401,403,404].includes(e.status ?? 0)) {
        forgetDeniedPin(e); publish('')
        status('Project access unavailable. This account needs Docs project access.')
      } else status('Could not load projects. Refresh to check access.')
    }
  }
  async function lookup(resumeId?: string) {
    unavailable = false
    reset()
    if (!projectId) return discover()
    const ticket = generation
    busy = true
    controls()
    try {
      const result = await api({ op:'list', projectId })
      if (ticket !== generation) return
      const selected = result.sessions.find(item => item.accepted && item.sessionId === resumeId)
      if (selected) return open(selected)
      if (resumeId && result.sessions.every(item => uuid.test(item.sessionId) && typeof item.accepted === 'boolean')) {
        forget(pin)
        remember('')
        publish('')
        status('Session no longer available.')
      }
      show('create', projectRole === 'owner')
      if (!result.sessions.length) status('No sessions or invitations yet.')
      for (const item of result.sessions) {
        button(el('rooms'), (item.accepted ? '' : 'Join · ') + item.title + ' · ' + item.role,
          () => item.accepted ? open(item) : write({ op:'accept', projectId, sessionId:item.sessionId,
            invitationId:item.invitationId }, () => open(item)), 'entry')
      }
    } catch (cause) {
      const e = failure(cause)
      if (ticket !== generation) return
      failed(e)
    }
    busy = false
    controls()
  }
  // WKWebView can have an opaque origin without randomUUID.
  function requestId() {
    const bytes = crypto.getRandomValues(new Uint8Array(16))
    bytes[6] = (bytes[6] & 15) | 64
    bytes[8] = (bytes[8] & 63) | 128
    return Array.from(bytes, (b,i) => ([4,6,8,10].includes(i) ? '-' : '') + b.toString(16).padStart(2,'0')).join('')
  }
  async function write(fields: SessionBody, done?: Pending['done']) {
    if (busy || pending) return
    pending = { body:fields.op === 'project' ? fields : { ...fields, requestId:requestId() }, done }
    return retry(true)
  }
  async function retry(first = false) {
    if (busy || !pending || pending.blocked) return
    clearTimeout(timer)
    const ticket = ++generation
    const { body, done } = pending
    busy = true
    controls()
    if (agentRequest(body)) {
      let allowed = false
      try { allowed = await confirmAgent(body) }
      catch (cause) {
      const error = failure(cause)
        if (ticket !== generation) return
        busy = false
        if (!first && [400,409].includes(error.status ?? 0)) {
          pending.blocked = true
          status('Delivery unconfirmed.')
        } else {
          if (first) pending = null
          failed(error)
        }
        if (room) timer = setTimeout(refresh, 3000)
        controls()
        return
      }
      if (ticket !== generation) return
      if (!allowed) {
        busy = false
        if (first) {
          pending = recipient = undefined
          mode.value = ''
          keepDraft()
        } else if (pending) pending.blocked = true
        controls()
        status(first ? 'Agent target changed. Nothing sent.' : 'Delivery unconfirmed.')
        timer = setTimeout(refresh, 3000)
        return
      }
    }
    try {
      const saved = await saveDraft()
      if (ticket !== generation) return
      if (!saved) {
        busy = false
        if (first) pending = null
        controls()
        status(first ? 'Could not save the request. Nothing sent.' : 'Could not save the retry. Delivery remains unconfirmed.')
        if (room) timer = setTimeout(refresh, 3000)
        return
      }
      const result = await api(body)
      if (ticket !== generation) return
      pending = null
      busy = false
      status('')
      done?.(result)
      if (ticket !== generation) return
      if (room) { saveDraft(); refresh() }
    } catch (cause) {
      const error = failure(cause)
      if (ticket !== generation) return
      busy = false
      if (agentRequest(body) && [400,409,412].includes(error.status ?? 0)) {
        // Never fall back to an unbound request, including on mixed versions.
        execute = false
        if (first) {
          pending = recipient = undefined
          mode.value = ''
        } else if (pending) pending.blocked = true
        status(first ? 'Destination could not be confirmed. Check the project and choose again.'
          : 'Delivery unconfirmed. Check history before sending again.')
        keepDraft()
        timer = setTimeout(refresh, 3000)
      } else if (error.status === 403 && room) {
        clearEvidence()
        pending = null
        online = false
        execute = false
        el('refreshSession').textContent = 'Check access'
        status('Permission denied. Check project access before trying again.')
        show('refreshSession', true)
      } else failed(error)
      if (room && !pending) saveDraft()
      if (room && pending) timer = setTimeout(refresh, 3000)
    }
    controls()
  }
  function clearMessage() {
    recipient = selection = undefined
    input.value = ''
    mode.value = 'message'
    const current = room
    requestAnimationFrame(() => {
      if (room === current && (document.activeElement === document.body || el('compose').contains(document.activeElement)))
        field()?.focus({ preventScroll:true })
    })
  }
  async function submit() {
    controls()
    if (!recipient || el('send').disabled || !stillSelected()) return
    const text = input.value.trim()
    const sent = clearMessage
    if (mode.value === 'message') return write({ op:'message', ...scope(), text }, sent)
    const target = mode.value === 'invoke' ? { checkpointId:recipient.checkpointId, expectedTarget:recipient.expectedTarget } : { run:recipient.run }
    return write({ op:mode.value, ...scope(), ...target, text }, sent)
  }
  function form(id: string, action: () => void) {
    el(id).onsubmit = event => { event.preventDefault(); action() }
  }
  el('findProjects').onclick = () => {
    el('findProjects').textContent = 'Refresh projects'
    discover()
  }
  async function candidates() {
    const selected = room, list = el('candidates')
    memberId = null
    list.textContent = 'Checking membership…'
    controls()
    try {
      const { members } = await directory('members')
      if (selected !== room || !list.closest('details')?.open) return
      list.replaceChildren()
      for (const person of members) {
        if (!uuid.test(person.id) || !person.name || currentPeople.has(person.id)) continue
        button(list, person.name, () => {
          memberId = person.id
          for (const choice of list.children) choice.setAttribute('aria-pressed', String(choice === target))
          controls()
        })
        const target = list.lastElementChild
        target?.setAttribute('aria-pressed','false')
      }
      if (!list.children.length) list.textContent = 'No other project members available.'
    } catch {
      if (selected === room) list.textContent = 'Cannot verify members. Reopen to check access.'
    }
  }
  form('create', () => {
    const title = el('titleField').value.trim()
    if (title) write({ op:'create', projectId, title }, result => {
      el('titleField').value = ''
      open({ title, role:'owner', sessionId:result.sessionId })
    })
  })
  form('invite', () => {
    const userId = memberId
    if (!userId || currentPeople.has(userId)) return
    write({ op:'invite', ...scope(), userId, role:(el('invite').elements.namedItem('role') as HTMLSelectElement).value }, () => {
      memberId = null
      el('candidates').textContent = 'Invitation sent.'
      status('Invitation sent.')
    })
  })
  el('send').onclick = submit
  el('back').onclick = () => { rememberSelection(); lookup() }
  el('leave').onclick = close
  el('refreshSession').onclick = () => room ? refresh() : lookup()
  el('retrySession').onclick = () => retry()
  el('keepSessionDraft').onclick = async () => {
    if (busy || !pending?.blocked || !room) return
    clearTimeout(timer)
    const ticket = ++generation, request = pending, original = recipient
    busy = true
    controls()
    pending = recipient = undefined
    const saved = await saveDraft()
    if (ticket !== generation) return
    busy = false
    if (saved) mode.value = ''
    else {
      pending = request
      recipient = original
    }
    controls(true)
    if (saved) el('recipientWarning').focus()
    status(saved ? 'Draft kept. Check history before sending again.' : 'Could not save the draft. Your original request is still pending.')
    timer = setTimeout(refresh, 3000)
  }
  mode.onchange = () => chooseRecipient(mode.value)
  el('objective').onchange = () => chooseRecipient('invoke')
  input.oninput = () => {
    if (!room || restoring || pending || busy || room.role === 'viewer') return
    el('leave').textContent = 'Done'
    selection = undefined
    if (!recipient && mode.value === 'message') recipient = chosen(mode.value)
    keepDraft()
    controls()
  }
  el('projectPane').ontoggle = () => {
    if (el('projectPane').open) el('members').querySelector('details')!.open = false
  }
  el('members').querySelector('details')!.ontoggle = event => {
    if (event.target instanceof HTMLDetailsElement && event.target.open) {
      el('projectPane').open = false
      if (room?.role === 'owner') candidates()
    }
  }
  // A normal Send keystroke must not replace the current selection with
  // a newline while the user is being asked to confirm a changed recipient.
  el('compose').addEventListener('keydown', event => {
    if (mode.value || event.target !== field() || event.key !== 'Enter' || event.isComposing || event.shiftKey ||
        (mobile && !event.metaKey && !event.ctrlKey)) return
    event.preventDefault()
    event.stopPropagation()
    el('recipientWarning').focus()
  }, true)
  dialog.onkeydown = event => {
    event.stopPropagation()
    if (!mobile && !event.defaultPrevented && event.key === 'Escape' && !event.isComposing) {
      event.preventDefault()
      if (document.getElementById('RunReview')?.hidden === false) closePane()
      else close()
    }
    if (!event.isComposing && event.key === 'Enter' && (event.metaKey || event.ctrlKey) && event.target === input) {
      event.preventDefault()
      submit()
    }
  }
  dialog.oncancel = event => { event.preventDefault(); close() }
  async function start(resume = false) {
    homeRead++
    reset()
    if (mobile) {
      // The sheet must be dismissible even while the host reads its private
      // project pointer. Closing invalidates any late reply before discovery.
      const ticket = generation
      show('findProjects', false)
      status('Opening shared sessions…')
      if (!(dialog instanceof HTMLDialogElement)) throw Error('Expected a session dialog')
      dialog.showModal()
      let saved
      try { saved = await mobile.postMessage({ restore:true }) } catch {}
      if (ticket !== generation) return
      if (typeof saved !== 'string') {
        show('findProjects', true)
        status(saved?.status === 401 ? 'Sign in again to open shared projects.'
          : 'Could not restore your last project.')
        return
      }
      pin = saved
    } else {
      pane('')
      dialog.hidden = false
      dialog.setAttribute('open','')
      dialog.focus()
    }
    discover(resume)
  }
  if (mobile) {
    start(true)
  } else {
    document.getElementById('openSessions')!.onclick = () => start()
    window.resumeShared = document.getElementById('pinnedSession')!.onclick = () => start(true)
    window.restoreShared = async value => {
      if (!value || dialog.hasAttribute('open')) return
      pin = value
      const ticket = ++homeRead
      const [projectId,sessionId] = pin.split(':')
      try {
        const data = await recover({projectId,sessionId})
        if (ticket === homeRead) publish(data ? summary(data).lines.join(' · ') : 'Shared sessions')
      } catch (cause) {
        const e = failure(cause)
        if (ticket !== homeRead) return
        if (unsupported(e)) {
          unavailable = true
          publish('')
        } else if ([401,403,404].includes(e.status ?? 0)) { forgetDeniedPin(e); publish('') }
        else publish('Reconnect to shared project')
      }
    }
    setInterval(() => { if (!unavailable && pin && !dialog.hasAttribute('open') && !document.hidden) window.restoreShared(pin) }, 15000)
  }
})()
