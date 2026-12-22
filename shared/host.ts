// One host per window. A read may be an Active Work preview and never changes selection.
type HomeMount = Parameters<typeof MewUI.mountHome>[1]
type ThreadTarget = ReturnType<HomeMount['target']>
type HomeStateView = Awaited<ReturnType<HomeMount['host']['read']>>
interface SharedHost extends Host {
  updateFileTools(): void
  refresh(): void
  mount(): Promise<void>
  leave(): Promise<void>
  setProvider(state: ProviderState | null): void
  confirmed(request: CloudRequest): Promise<void>
  previewChanged():void
}
const workspaceHost: SharedHost = (() => {
  const { home } = MewUI
  const listeners = new Set<() => void>()
  const pendingPassages = new Set()
  let view: ReturnType<typeof MewUI.mountHome>,
    provider: ProviderState | null,
    checking = true,
    busy = false,
    chrome: ReturnType<typeof MewUI.chrome>
  const equals = (a?: ThreadTarget, b?: ThreadTarget) => !!a && !!b && a.workspaceId === b.workspaceId && a.threadId === b.threadId
  const storage = composerStorage(
    () => (equals(target(), view?.current()) ? (destination().repository ?? null) : null),
    publish
  )
  const error = (e:unknown) => report(e)
  function target() {
    const { repository, item } = destination()
    if (repository) return { workspaceId: repository, threadId: repository }
    if (!item) throw Error('Select a project')
    return item.id === 'home'
      ? home
      : { workspaceId: item.id, threadId: localHome.threadBooks?.[item!.id]?.current || item.id }
  }

  function publish() {
    if (!view) return
    const { thread, serverStatus } = snapshot()
    const cloud = !!destination().repository
    view.paint({
      title: thread.record.title,
      cloud,
      waiting: thread.ui.pendingPrompt?.kind === 'user_input',
      models: thread.modelState.models.length > 0,
      speed: !thread.ui.isStreaming && thread.modelState.selectedServiceTier !== undefined &&
        models().some(m => m.id === thread.modelState.selectedModel && m.supportsFast),
      reasoning: thread.modelState.reasoningOptions.length > 0,
      needsConnection: !cloud && serverStatus.authState === 'unauthenticated'
    })
    for (const notify of listeners) notify()
  }
  function turns(t: ThreadTarget) {
    if (t.workspaceId.startsWith('https://github.com/')) {
      return [...cards.values()].filter(r => r.project === t.workspaceId).sort((a, b) => a.at - b.at)
    }
    return localHome.runs.filter(r =>
      equals(t, home) ? r.project === 'home' : r.project === t.workspaceId && (r.group || r.project) === t.threadId
    )
  }
  // A filename is a hint for the user. Only a local conversation can
  // offer an existing document or the normal authorized file chooser.
  let openedArtifact: {id:string, message:string, target:ThreadTarget} | undefined
  function artifact(message: Parameters<HomeMount['artifact']>[0]) {
    const current = target()
    if (message.role !== 'assistant' || !equals(view?.current(), current) || destination().repository) return
    const name = message.content?.match(/`([^`/\\\r\n]+\.(?:md|markdown))`/i)?.[1]
    if (!name || !turns(current).some(run => run.id + '-output' === message.id)) return
    const known = () => file?.name === name && openedArtifact?.id === file.id &&
      openedArtifact.message === message.id && equals(openedArtifact.target, current)
    return { name, hint: known() ? 'Show open document' : 'Choose this Markdown file…', open() {
      if (destination().repository || !equals(current, target()) || !equals(current, view.current())) return
      if (known()) return pane('Writing')
      const previous = file?.id
      openDocument('openMarkdown').then(() => {
        if (file?.name === name && file.id !== previous && equals(current, target()))
          openedArtifact = { id:file.id, message:message.id, target:current }
      }).catch(report)
    } }
  }
  function models() {
    return (provider?.models || []).map((m, i) => ({
      id: m.id,
      model: m.id,
      displayName: m.name || m.id,
      description: '',
      reasoningEfforts: m.efforts || [],
      supportsFast: m.supportsFast,
      supportsUltrafast: m.supportsUltrafast,
      defaultEffort: m.defaultEffort,
      isDefault: !!m.isDefault || (!provider?.models?.some(x => x.isDefault) && i === 0)
    }))
  }
  const stamp = (value?:number) => new Date(value && Number.isFinite(value) ? value : 0).toISOString()
  function projectList() {
    function thread(workspaceId:string, threadId:string, title:string, isArchived = false): HomeStateView['projects'][number]['threads'][number] {
      const row = turns({ workspaceId, threadId }).at(-1)
      const status = row?.active
        ? localHome.questions?.[row.id]
          ? 'input_needed'
          : /approval/i.test(row.status)
            ? 'approval_needed'
            : 'running'
        : /error|fail/i.test(row?.status ?? '')
          ? 'failed'
          : 'idle'
      return {
        workspaceId,
        threadId,
        title,
        automation: !!row?.automation,
        startedByHome: false,
        ...(repos.has(workspaceId) ? { execution: 'remote' } : {}),
        unread: false,
        backgroundTasks: 0,
        status,
        isArchived,
        lastModified: stamp(row?.at)
      }
    }
    const projects = localHome.projects
      .filter(p => p.id !== 'home')
      .map(p => ({
        id: p.id,
        name: p.name,
        path: p.path ?? '',
        threads: (localHome.threadBooks?.[p.id]?.entries || [{ id: p.id, name: p.name }]).map(entry =>
          thread(
            p.id,
            entry.id,
            entry.id === p.id ? p.name : entry.name,
            entry.id !== (localHome.threadBooks?.[p.id]?.current || p.id)
          )
        )
      }))
    for (const id of repos) {
      const name = id.replace('https://github.com/', '') + ' · Cloud'
      projects.push({ id, name, path: id, threads: [thread(id, id, name)] })
    }
    return projects
  }
  function today() {
    const data = localHome.today
    return {
      ...data,
      items: data.items.map(item => {
        const row = item.run && localHome.runs.find(run => run.id === item.run)
        return row
          ? {
              ...item,
              target:
                row.project === 'home' ? home : { workspaceId: row.project, threadId: row.group || row.project }
            }
          : item
      })
    }
  }

  function validate(requested: ThreadTarget) {
    if (
      !equals(requested, home) &&
      !projectList().some(p => p.threads.some(t => !t.isArchived && equals(t, requested)))
    )
      throw Error('This thread is unavailable. Choose it again in Projects.')
  }
  async function navigate(next: ThreadTarget) {
    const from = target()
    validate(next)
    if (busy || mutations) throw Error('Finish the current action first.')
    await storage.leave()
    if (!equals(from, target()) || busy || mutations)
      throw Error('The destination changed. Choose a project again.')
    if (repos.has(next.workspaceId)) await choose(next.workspaceId)
    else await selectProject('homeSelect', equals(next, home) ? 'home' : next.workspaceId)
    closePane()
  }
  function snapshot(t = target()): HomeStateView & {thread: NonNullable<HomeStateView['thread']>} {
    const repository = repos.has(t.workspaceId) ? t.workspaceId : null
    const item = localHome.projects.find(p => p.id === (equals(t, home) ? 'home' : t.workspaceId))
    if (!item && !repository) throw Error('Choose a project.')
    const isHome = equals(t, home)
    const rows = turns(t)
    const active = rows.find(r => r.active)
    const clock = stamp(Date.now())
    const catalog: (NonNullable<HomeStateView['thread']>['modelState']['models'][number] & {defaultEffort?:string, supportsFast?:boolean})[] = repository
      ? [
          {
            id: 'managed',
            model: 'managed',
            displayName: 'Cloud',
            hostManaged: true,
            description: '',
            reasoningEfforts: [],
            isDefault: true
          }
        ]
      : models()
    const model = catalog.find(m => m.id === $('model').value) || catalog.find(m => m.isDefault) || catalog[0]
    const speed = settings['speed.' + t.threadId]
    const selectedServiceTier = repository ? undefined : speed === 'ultrafast' && model?.supportsUltrafast
      ? 'ultrafast' as const : speed === 'fast' && model?.supportsFast ? 'fast' as const : 'flex' as const
    const stored = settings['reasoning.' + model?.id]
    const effort = model?.reasoningEfforts.includes(stored)
      ? stored
      : model?.defaultEffort || model?.reasoningEfforts[0]

    const title = repository
      ? repository.replace('https://github.com/', '') + ' · Cloud'
      : localHome.threadBooks?.[item!.id]?.entries.find(x => x.id === t.threadId && x.id !== item!.id)?.name ||
        item!.name
    type Message = NonNullable<HomeStateView['thread']>['ui']['chatMessages'][number]
    const chatMessages = rows.flatMap<Message>(r => {
      const common = { kind: 'text' as const, requestId: r.id, timestamp: stamp(r.at) }
      const message = r.output || r.progress || ''
      const failed =
        /failed|error|cancel|interrupted|expired|timed_out|unconfirmed|reconnecting|disconnected/i.test(r.status)
      const response =
        failed && message
          ? message + '\n\n' + r.status
          : message || (!/^(complete|completed|done|success|succeeded)$/i.test(r.status) ? r.status : '')
      const prompt = r.attachments?.length ? r.prompt + '\n' + r.attachments.join(' · ') : r.prompt
      if (!repository && r.timeline?.length) {
        const events = r.timeline
        const history: Message[] = [{ ...common, role: 'user', id: r.id + '-prompt', content: prompt }]
        const last = events.findLast(event => !event.phase && event.role === 'assistant')
        for (const event of events) {
          const base = { requestId: r.id, timestamp: stamp(event.at), role: event.role,
            id: event === last ? r.id + '-output' : r.id + '-item-' + event.id, content: event.content }
          const state = event.state === 'running' && !r.active ? 'canceled' : event.state || 'completed'
          if (event.phase) history.push({ ...base, kind: 'activity', isStreaming: false,
            activityLabel: event.content, activityPhase: event.phase, activityState: state,
            activityItemId: event.id, activityCommandDisplay: event.command, activityCommandCwd: event.cwd,
            activityToolOutput: event.output, activityFilePaths: event.paths, activityToolName: event.tool,
            activityStartedAtMs: event.at, activityEndedAtMs: event.ended })
          else if (event.content) history.push({ ...base, kind: 'text', isStreaming: state === 'running' })
        }
        if (failed || (!last && r.output)) history.push({ ...common, role: 'assistant', id: r.id + '-status',
          content: last ? r.status : response })
        return history
      }
      return [
        { role: 'user' as const, id: r.id + '-prompt', content: prompt, ...common },
        { role: 'assistant' as const, id: r.id + '-output', content: response, ...common }
      ].filter(m => m.content)
    })
    const pending = active && !repository && localHome.questions?.[active.id]
    const decision = active && !repository && localHome.decisions?.[active.id]
    const actions = [
      { id: 'decline', label: 'Decline', tone: 'deny' as const, response: { decision: 'decline' as const } },
      { id: 'accept', label: 'Allow once', tone: 'allow' as const, response: { decision: 'accept' as const } }
    ]
    const pendingPrompt: NonNullable<HomeStateView['thread']>['ui']['pendingPrompt'] = decision ? {
      kind: 'approval', request: { id: decision.token, summary: decision.detail, actions,
        ...(decision.command ? { kind: 'command_execution', method: 'item/commandExecution/requestApproval', command: decision.detail } as const
          : { kind: 'file_change', method: 'item/fileChange/requestApproval' } as const) }
    } : pending
      ? {
          kind: 'user_input' as const,
          request: {
            id: pending.token,
            questions: pending.questions.map(question => ({ ...question, preserveOptionValues: true }))
          }
        }
      : undefined
    const authState =
      repository || provider?.accountLabel ? 'authenticated' : checking ? 'checking' : 'unauthenticated'
    return {
      available: true,
      home,
      priorities: today(),
      capabilities: { remote: true },
      hiddenModelIds: [],
      activeWork: false,
      serverStatus: { authState, isConnected: authState === 'authenticated', updatedAt: clock },
      projects: projectList(),
      thread: {
        target: t,
        record: {
          id: t.threadId,
          title,
          role: isHome ? 'home' : undefined,
          isArchived: false,
          createdAt: stamp(rows[0]?.at),
          lastModified: stamp(rows.at(-1)?.at)
        },
        cwd: item?.path,
        ui: { chatMessages, isStreaming: !!active, activeRequestId: active?.id, pendingPrompt },
        modelState: {
          models: catalog,
          selectedModel: repository ? 'managed' : model?.id,
          reasoningOptions: model?.reasoningEfforts || [],
          selectedServiceTier,
          selectedReasoningEffort: effort,
          selectedApprovalMode: 'ask',
          isRefreshing: checking && !repository,
          updatedAt: clock
        }
      }
    }
  }

  async function act(a: Parameters<HomeMount['host']['act']>[0]) {
    if (!a || typeof a.action !== 'string') throw Error('Unknown action.')
    if (a.action === 'approval') {
      const run = turns(a.target).find(r => r.active)
      if (!run || busy || mutations || !equals(a.target, target()) || !equals(view.current(), a.target) ||
          repos.has(a.target.workspaceId) || localHome.decisions?.[run.id]?.token !== a.requestId ||
          !('decision' in a.response) || !['accept','decline'].includes(String(a.response.decision)))
        throw Error('Review the current approval in its local thread.')
      busy = true
      try {
        await syncHome('homeDecision', { id: run.id, token: a.requestId, decision: a.response.decision })
      } finally { busy = false }
      return {}
    }
    if (a.action === 'input') {
      const run = turns(a.target).find(r => r.active)
      const pending = run && localHome.questions?.[run.id]
      if (!pending || pending.token !== a.requestId || !equals(a.target, target()) || busy || mutations || repos.has(a.target.workspaceId))
        throw Error('This question changed. Review it again.')
      const responses = pending.questions.map(q => a.answers?.[q.id]?.answers?.[0])
      if (responses.some(text => typeof text !== 'string' || !text.trim()))
        throw Error('Answer each question before continuing.')
      const field = document.activeElement
      busy = true
      try {
        await syncHome('homeAnswer', { id: run.id, token: pending.token, responses })
      } catch (error) {
        if (error instanceof Error && (error.message === 'Session changed' || error.message.startsWith('Session expired'))) throw error
        // The inline error grows below the answer. Keep it in view only
        // while this question still owns focus.
        requestAnimationFrame(() => {
          if (equals(a.target, target()) && field?.isConnected &&
              (field === document.activeElement || field.closest('[data-testid=chat-inline-disambiguation]')?.contains(document.activeElement)))
            view.showLatest()
        })
        throw Error('Could not confirm your answer. Check the question and try again.')
      } finally {
        busy = false
      }
      if (field?.closest('[data-testid=chat-inline-disambiguation]')) requestAnimationFrame(() => {
        if (document.activeElement === document.body && equals(a.target, target()))
          view?.focus()
      })
      return {}
    }
    const t = target()
    if (!('target' in a) || !equals(a.target, t) || mutations || !equals(view.current(), t))
      throw Error('The destination changed. Select the intended project and retry.')
    if (a.action === 'seen') return {}
    if (destination().repository && 'message' in a && (a.files?.length || a.images?.length || a.skills?.length))
      throw Error('This destination only supports text.')
    if (busy) throw Error('Wait for the previous action to finish.')
    const { repository, item } = destination()
    const running = turns(t).find(r => r.active)
    if (a.action === 'settings') {
      if (repository || a.approvalMode || running)
        throw Error('Change execution settings in Settings before starting work.')
      const m = models().find(m => m.id === (a.model || snapshot().thread.modelState.selectedModel))
      if (!m || (a.reasoningEffort && !m.reasoningEfforts.includes(a.reasoningEffort)))
        throw Error('Refresh models in Settings.')
      if (a.serviceTier !== undefined && !(a.serviceTier === 'flex' ||
          (a.serviceTier === 'fast' && m.supportsFast) || (a.serviceTier === 'ultrafast' && m.supportsUltrafast)))
        throw Error('This speed is unavailable for the selected model.')
      busy = true
      try {
        if (a.model) await setPreference('model', m.id)
        if (a.reasoningEffort) await setPreference('reasoning.' + m.id, a.reasoningEffort)
        if (a.serviceTier) await setPreference('speed.' + t.threadId, a.serviceTier)
      } finally {
        busy = false
      }
      return {}
    }
    busy = true
    try {
      if (a.action === 'cancel' && running) {
        if (repository) {
          await call('cancel', { id: running.id })
          await refresh(running.id)
        } else await syncHome('homeCancel', { id: running.id })
        return {}
      }
      if ((a.action !== 'send' && a.action !== 'steer') || typeof a.message !== 'string' || !a.message.trim())
        throw Error('This action is unavailable for the selected project.')
      const prompt = a.message.trim()
      if (repository) {
        if (running || a.action !== 'send' || posting || pending)
          throw Error('Resolve the previous cloud request before sending again.')
        if ($('write').checked || passage?.prompt === prompt || pendingPassages.has(prompt))
          throw Error('Document passages and folder edits stay on this Mac.')
        try {
          await start({ project: repository, prompt })
        } catch (error) {
          const request = pending as CloudRequest | undefined
          if (request?.project === repository && request.prompt === prompt) {
            storage.retain(request)
          }
          throw error
        }
      } else {
        if (a.action === 'steer' && (!running || a.requestId !== running.id || localHome.questions?.[running.id]))
          throw Error('This run is no longer active.')
        if (item?.id !== localHome.selected) throw Error('Project changed.')
        if (!provider?.accountLabel) throw Error('Connect ChatGPT in Settings before sending local work.')
        if (a.action === 'send' && running) throw Error('Wait for the active task or send a follow-up.')
        const selection = snapshot().thread.modelState
        const key = 'speed.' + t.threadId
        if (!running && settings[key] && settings[key] !== selection.selectedServiceTier) {
          if (provider.models?.length) await setPreference(key, 'flex')
          throw Error('Saved speed unavailable. Review the model and speed before sending again.')
        }
        await sendLocal(prompt, selection, { files:a.files, images:a.images, skills:a.skills })
        writingDraft = false
      }
      return {}
    } finally {
      busy = false
    }
  }

  const host: HomeMount['host'] = {
    async read({ target: requested = target() } = {}) {
      validate(requested)
      return snapshot(requested)
    },
    act,
    async listSkills(scope) {
      const current = target()
      if (destination().repository || (scope.target && !equals(current, scope.target)) ||
          (scope.workspaceId && scope.workspaceId !== current.workspaceId)) return []
      const list = await call('homeSkills', { id:localHome.selected, current:equals(current, home) ? undefined : current.threadId })
      return equals(current, target()) ? list : []
    },
    async changePriorities(change) {
      try {
        await syncHome('homePriorities', change)
      } catch {
        await syncHome()
        throw Error('Priorities changed. Review the list and retry.')
      }
      return today()
    },
    async copyText(text) {
      if (typeof text !== 'string') throw Error('Expected text.')
      await navigator.clipboard.writeText(text)
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
  function updateFileTools() {
    renderPanels(chrome)
  }
  return {
    async mount() {
      if (view) return
      await storage.load()
      MewUI.groupSettings($('Settings'), pane)
      configurePanels()
      view = MewUI.mountHome($('homeView'), {
        host,
        target,
        artifact,
        open: pane,
        toggle: togglePane,
        drafts: storage.store,
        error,
        navigate: next => navigate(next).catch(report)
      })
      publish()
    },
    refresh: publish,
    setProvider(state) {
      provider = state
      checking = !!state?.active
      publish()
    },
    async beforeDestination() {
      if (busy || mutations) throw Error('Finish the current action before changing projects.')
      await storage.leave()
      if (busy || mutations) throw Error('The destination changed. Select it again.')
    },
    leave: storage.leave,
    confirmed: storage.confirmed,
    unsaved: storage.unsaved,
    focus() {
      if ($('sessions')?.hasAttribute('open')) {
        const review = $('reviewSource')
        return (review.hidden || review.disabled ? $('leave') : review).focus()
      }
      view?.focus()
    },
    keydown(event) {
      if (event.key.toLowerCase() === 'b' && !event.altKey && !event.shiftKey) {
        event.preventDefault()
        togglePane('Projects')
        if (!aside.hidden) $('browserTabs').querySelector('button')?.focus()
        return
      }
      if (event.key.toLowerCase() === 's' && !aside.hidden && !$('Writing').hidden && file) {
        event.preventDefault()
        $('save').click()
      }
    },
    editor(store) {
      chrome = MewUI.chrome(
        $('divider'),
        $('fileTools'),
        $('fileFacts'),
        closePane,
        () => {
          aside.classList.toggle('expanded')
          updateFileTools()
        },
        toggleFileMenu
      )
      return MewUI.mountFile($('fileEditor'), { ...store, error })
    },
    updateFileTools,
    populateModels,
    prepareProject,
    disclosure,
    panelChanged,
    onConnection,
    showUsage,
    fileUpdated,
    previewChanged: hideFileMenu,
    passage(message) {
      const box = document.querySelector<HTMLTextAreaElement>('#homeView .composer-textarea')
      if (!equals(target(), home) || !equals(view.current(), home) || !box || box.value || mutations || busy)
        throw Error('Return to Home with an empty message before discussing a passage.')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, message)
      pendingPassages.add(message.trim())
      box.dispatchEvent(new Event('input', { bubbles: true }))
      box.focus()
    }
  }
})()
