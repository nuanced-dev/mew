import { createRoot } from 'react-dom/client'
import { createPortal, flushSync } from 'react-dom'
import { useLayoutEffect, useRef, useState } from 'react'
import {
  HomeThreads,
  ThreadUiRoot,
  ChatComposer,
  createHomeSelection,
  GLOBAL_HOME_WORKSPACE_ID,
  CommandButton,
  Icon,
  FileEditor,
  EditorView,
  captureAnchor,
  createEditorHistory,
  undo,
  redo,
  setStyleNonce,
  HomeDivider,
  BesideToolbar,
  DocumentFooter,
  SettingsPage,
  SettingsRow,
  SettingsSection
} from '@nuanced/ui'

const nonce = document.querySelector('meta[name="editor-nonce"]')?.content
if (!nonce || !/^[A-Za-z0-9+/]{32}$/.test(nonce)) throw Error('Missing editor stylesheet authorization')
setStyleNonce(nonce)
const scheme = matchMedia('(prefers-color-scheme: dark)')
const theme = () => {
  document.documentElement.dataset.theme = scheme.matches ? 'dark' : 'light'
}
theme()
scheme.addEventListener('change', theme)

const home = { workspaceId: GLOBAL_HOME_WORKSPACE_ID, threadId: 'home' }
function Header({ adapter }) {
  return (
    <nav className="mew-nav" aria-label="Workspace">
      <CommandButton
        variant="icon"
        aria-label="Projects"
        aria-controls="Projects Recent"
        title="Projects and Recent"
        onClick={() => adapter.toggle('Projects')}
      >
        <Icon name="sidebar" />
      </CommandButton>
      <CommandButton
        variant="icon"
        aria-label="Open document"
        aria-controls="Writing"
        title="Open document"
        onClick={() => adapter.toggle('Writing')}
      >
        <Icon name="doc" />
      </CommandButton>
    </nav>
  )
}

function ResumeProject({ container }) {
  const [summary, setSummary] = useState(() => window.sharedSummary)
  useLayoutEffect(() => {
    const update = () => setSummary(window.sharedSummary)
    window.addEventListener('sharedProject', update)
    update()
    return () => window.removeEventListener('sharedProject', update)
  }, [])
  const [slot, setSlot] = useState(null)
  useLayoutEffect(() => {
    const locate = () => setSlot(container.querySelector('.active-work.priorities'))
    const observer = new MutationObserver(locate)
    observer.observe(container, { childList: true, subtree: true })
    locate()
    return () => observer.disconnect()
  }, [container])
  return summary && slot ? createPortal(
    <button className="shared-resume" onClick={() => window.resumeShared()} title={summary}>
      <strong>Shared project</strong> · {summary}
    </button>, slot
  ) : null
}

function mountHome(container, adapter) {
  const selection = createHomeSelection(adapter.target())
  const host = { ...adapter.host, selection }
  const root = createRoot(container, { onUncaughtError: adapter.error })
  const positions = new Map()
  let view, transition, transcript
  function focus() {
    if (transition) {
      transition.focus = true
      return
    }
    if (!view?.focusComposer()) return
    const key = view.conversationKey
    const saved = positions.get(key)
    if (!saved) return
    positions.delete(key)
    if (!view.restorePosition(saved.position)) return
    // A remounted composer may no longer own the selection. Restore offsets
    // only when this host still holds the very same draft object.
    const field = document.activeElement
    if (saved.draft && adapter.drafts.read(key) === saved.draft && container.contains(field) &&
        field instanceof HTMLTextAreaElement && field.value === saved.draft.text) {
      const { start, end, direction, scrollTop } = saved.position.selection
      field.setSelectionRange(start, end, direction)
      field.scrollTop = scrollTop
    }
  }
  const viewOptions = {
    preserveComposerFocus: true,
    preserveTranscriptPosition: true,
    onTranscriptScroll(next) {
      const last = transcript
      transcript = next
      // A queued scroll can arrive after output grows but before the resize
      // observer. Only follow a stationary viewport that was already at the end.
      if (!last?.atEnd || next.atEnd || transition || next.conversationKey !== last.conversationKey ||
          next.conversationKey !== view?.conversationKey || !next.clientHeight || !next.clientWidth) return
      if (next.scrollTop === last.scrollTop && next.scrollHeight > last.scrollHeight &&
          next.clientHeight === last.clientHeight && next.clientWidth === last.clientWidth) view.scrollToBottom()
    },
    ref(next) {
      view = next
      if (!view || !transition || transition.from === view.conversationKey) return
      const requested = transition.focus
      transition = undefined
      if (requested && (document.activeElement === document.body || container.contains(document.activeElement))) focus()
    }
  }
  const paint = ({ title, cloud, models, reasoning, needsConnection, waiting }) => {
    const selected = adapter.target()
    container.toggleAttribute('data-home', selected.workspaceId === home.workspaceId)
    const current = selection.current()
    if (current.workspaceId !== selected.workspaceId || current.threadId !== selected.threadId) {
      const position = view?.capturePosition()
      if (position) {
        const key = position.conversationKey
        positions.set(key, { position, draft: adapter.drafts.read(key) })
        if (positions.size > 100) positions.delete(positions.keys().next().value)
        transition = { from: key, focus: false }
      }
      selection.select(selected)
    }
    const composer = {
      attachments: false,
      skills: false,
      diagrams: false,
      allowFollowUp: !cloud,
      renderArtifact(message) {
        const file = adapter.artifact(message)
        return file ? <CommandButton variant="quiet" className="mew-artifact" title={file.hint} onClick={file.open}>
          <Icon name="doc" />{file.name}
        </CommandButton> : null
      },
      allowQuestionDismiss: false,
      placeholder: needsConnection
        ? 'Connect ChatGPT in Settings for local work'
        : cloud
          ? 'Message cloud worker…'
          : waiting ? 'Draft a follow-up…' : 'Message…',
      settings: cloud || !models ? [] : reasoning ? ['model', 'reasoning'] : ['model'],
      destination:
        selected.workspaceId !== home.workspaceId || needsConnection || waiting ? (
          <>
            {waiting && <label className="mew-draft-label" htmlFor="chat-composer-input">Follow-up draft</label>}
            {selected.workspaceId !== home.workspaceId && <span title={title}>{title}</span>}
            {needsConnection && (
              <CommandButton className="connect-local" variant="quiet" onClick={() => adapter.open('Settings')}>
                Connect ChatGPT
              </CommandButton>
            )}
          </>
        ) : undefined
    }
    const header = <Header adapter={adapter} />
    root.render(
      <>
      <ResumeProject container={container} />
      <HomeThreads
        host={host}
        appName="Mew"
        toolbar={false}
        actions={header}
        drafts={adapter.drafts}
        view={viewOptions}
        composer={composer}
        openThread={adapter.navigate}
      />
      </>
    )
  }
  return { paint, focus, showLatest: () => view?.scrollToBottom(), current: selection.current }
}

function mountFile(container, store) {
  const root = createRoot(container, { onUncaughtError: store.error })
  const history = createEditorHistory()
  let current,
    fileId,
    drafts,
    reveal,
    revision,
    text = '',
    threads = []
  const view = () => {
    const node = container.querySelector('.cm-editor')
    if (!node) throw Error('Open a document first.')
    return EditorView.findFromDOM(node)
  }
  // FileEditor measures Add comment on a selection transaction. Reuse the
  // exact selection (including direction) after wrapping changes its line.
  const reflow = new ResizeObserver(([entry]) => {
    if (!entry.contentRect.width || !container.querySelector('.selection-comment')) return
    const editor = view()
    if (!editor.composing && !editor.state.selection.main.empty)
      editor.dispatch({ selection: editor.state.selection })
  })
  function persist(next, notes) {
    threads = next
    store.annotations(threads, notes)
    paint()
  }
  function paint() {
    const owner = current
    function assertCurrent() {
      if (!owner || owner !== current) throw Error('The document changed. Select the passage again.')
    }
    function change(id, apply, notes) {
      assertCurrent()
      if (!threads.some(t => t.id === id && !t.detached && t.status === 'open')) throw Error('This review has closed.')
      persist(
        threads.map(t =>
          t.id === id ? { ...t, ...apply(t), updatedAt: new Date().toISOString(), version: t.version + 1 } : t
        ),
        notes
      )
    }
    const suggestions = {
      drafts,
      reveal,
      getEditDisabledReason: candidate => store.unavailable(owner, candidate),
      list: threads.filter(t => !t.detached),
      contentHash: revision,
      onCreate: async (range, message) => {
        assertCurrent()
        if (range.content !== text || range.from < 0 || range.to > text.length || range.to <= range.from)
          throw Error('Select the passage again.')
        const id = crypto.randomUUID(),
          at = new Date().toISOString()
        const anchor = captureAnchor(text, range, revision)
        const passage = { from: range.from, to: range.to, quote: anchor.text }
        const remaining = drafts.afterPost({ kind: 'comment', fileId, passage }, message)
        persist([
          ...threads,
          {
            id,
            anchor,
            quote: anchor.text,
            status: 'open',
            source: 'user',
            messages: [{ from: 'user', text: message, at }],
            version: 1,
            createdAt: at,
            updatedAt: at
          }
        ], remaining)
        return id
      },
      onReply: async (id, message) => {
        assertCurrent()
        const thread = threads.find(t => t.id === id)
        const editId = thread?.messages.findLast(m => m.edit?.status === 'pending')?.edit.id
        const remaining = drafts.afterPost({ kind: 'reply', fileId, threadId: id, editId }, message)
        change(id, t => ({
          messages: [...t.messages, { from: 'user', text: message, at: new Date().toISOString() }]
        }), remaining)
        return true
      },
      onComplete: id => {
        change(id, () => ({ status: 'completed' }))
        store.reviewed(id)
      },
      onReanchor: (docId, movements) => {
        if (docId !== fileId || owner !== current) return
        const quotes = new Map(movements.map(m => [m.threadId, m.quote]))
        const next = threads.map(t =>
          quotes.has(t.id) && quotes.get(t.id) !== t.quote ? { ...t, quote: quotes.get(t.id) } : t
        )
        if (next.some((item, i) => item !== threads[i])) persist(next)
      },
      verifyEdit: (id, range, content, replacement) => {
        assertCurrent()
        return content === text && store.verify(owner, id, range, content, replacement)
      },
      onEdit: (id, editId, status, quote) => {
        change(id, t => ({
          status: 'completed',
          quote: quote ?? t.quote,
          messages: t.messages.map(m => (m.edit?.id === editId ? { ...m, edit: { ...m.edit, status } } : m))
        }))
        store.reviewed(id)
      }
    }
    root.render(
      <FileEditor
        diagrams={false}
        key={owner}
        fileId={fileId}
        content={text}
        styleNonce={nonce}
        suggestions={suggestions}
        history={history}
        onError={store.error}
        onChange={(next, ranges = []) => {
          if (owner !== current) return
          if (next.length < text.length) {
            // A selection can be deleted before the next animation frame.
            // Replace FileEditor's pending measurement for the old endpoint
            // using its frame key, leaving other CodeMirror measures intact.
            const editor = view()
            if (editor.state.selection.main.empty)
              editor.requestMeasure({ key: editor.dom.parentElement, read: () => {} })
          }
          text = next
          revision = crypto.randomUUID()
          const spans = new Map(ranges.map(r => [r.threadId, r]))
          threads = threads.map(t => {
            const span = spans.get(t.id)
            if (!span) return t
            const anchor = span.gone ? { ...t.anchor, gone: true } : captureAnchor(text, span, revision)
            return { ...t, quote: span.gone ? t.quote : anchor.text, anchor }
          })
          store.edit(threads)
        }}
      />
    )
  }
  return {
    open(file) {
      reflow.disconnect()
      current = file.id
      fileId = file.key
      drafts = store.drafts(file)
      reveal = undefined
      text = file.draft ?? file.original
      revision = crypto.randomUUID()
      // Never let context matching move an uncertain passage to a duplicate.
      // File retains detached threads without exposing them to inline editing.
      threads = (file.review?.annotations ?? []).map(thread => {
        const range = store.recoverRange(thread, text)
        return range ? { ...thread, anchor: captureAnchor(text, range, revision) } : { ...thread, detached: true }
      })
      if (file.review?.annotations) file.review.annotations = threads
      flushSync(paint)
      reflow.observe(view().dom)
    },
    refreshReview: paint,
    reveal(id) {
      const thread = threads.find(t => t.id === id && !t.detached && t.status === 'open')
      if (!thread) return
      const owner = current
      view().dispatch({ selection: { anchor: thread.anchor.from } })
      reveal = { id, at: Date.now() }
      flushSync(paint)
      requestAnimationFrame(() => {
        if (owner !== current || !view().hasFocus) return
        container.querySelector(`[data-thread="${CSS.escape(id)}"] .sg-reply-input`)?.focus()
      })
    },
    reject(id) {
      persist(threads.map(t => t.id === id ? { ...t, status: 'completed' } : t))
    },
    suggest(passage, range) {
      const existing = threads.find(t => t.id === passage.id)
      if (existing) return !existing.detached && existing.status === 'open'
      const anchor = captureAnchor(text, range, revision)
      if (anchor.text !== passage.quote) throw Error('Select the passage again.')
      const at = new Date().toISOString()
      const edit = { id: crypto.randomUUID(), find: passage.quote, replace: passage.reply, status: 'pending' }
      persist([
        ...threads,
        {
          id: passage.id,
          anchor,
          quote: anchor.text,
          status: 'open',
          source: 'conversation',
          messages: [{ from: 'agent', author: 'Home', text: 'Suggested revision', at, edit }],
          version: 1,
          createdAt: at,
          updatedAt: at
        }
      ])
      return true
    },
    focus() {
      if (current) view().focus()
    },
    get value() {
      return text
    },
    get selectionStart() {
      return view().state.selection.main.from
    },
    get selectionEnd() {
      return view().state.selection.main.to
    },
    get hidden() {
      return container.hidden
    },
    set hidden(hidden) {
      container.hidden = hidden
    },
    setSelectionRange(anchor, head) {
      view().dispatch({ selection: { anchor, head }, scrollIntoView: true })
    },
    replace(from, to, insert) {
      view().dispatch({
        changes: { from, to, insert },
        selection: { anchor: from + insert.length },
        userEvent: 'input'
      })
    },
    history(command) {
      ;(command === 'redo' ? redo : undo)(view())
    }
  }
}

// Preserve Mew's original controls, input values and event handlers across React layout changes.
function Control({ node }) {
  const slot = useRef()
  useLayoutEffect(() => {
    const original = node.parentNode
    slot.current.append(node)
    return () => {
      if (original?.isConnected) original.append(node)
    }
  }, [node])
  return <span className="mew-control" ref={slot} />
}
function chrome(split, top, footer, close, expand, menu) {
  const divider = createRoot(split),
    heading = createRoot(top),
    facts = createRoot(footer)
  const actions = document.getElementById('selectionActions')
  return function update({ open, title, content, saveState, error, expanded, menuOpen }) {
    divider.render(
      open && !expanded ? createPortal(<HomeDivider close={close} stackBelow={height => height * 0.44 < 510 ? 540 : 650} />, split.parentElement) : null
    )
    heading.render(
      open
        ? createPortal(
            <BesideToolbar title={title} expanded={expanded} expand={expand} close={close}>
              <Control node={actions} />
              <CommandButton
                variant="quiet"
                id="fileToggle"
                aria-expanded={menuOpen}
                aria-controls="fileMenu"
                onClick={menu}
              >
                File
              </CommandButton>
            </BesideToolbar>,
            top.parentElement
          )
        : null
    )
    facts.render(open ? <DocumentFooter content={content} saveState={saveState} saveError={error} /> : null)
  }
}

function groupSettings(container, open) {
  const items = new Map([...container.querySelectorAll('[id]')].map(node => [node.id, node]))
  const control = id => <Control key={id} node={items.get(id)} />
  const row = (id, label) => (
    <SettingsRow key={id} label={<label htmlFor={id}>{label}</label>}>
      {control(id)}
    </SettingsRow>
  )
  const settings = createRoot(container)
  const actions = createRoot(document.getElementById('browseActions'))
  flushSync(() => {
    actions.render(
      <>
        <CommandButton
          variant="icon"
          aria-label="Automations"
          title="Automations"
          onClick={() => open('Automations')}
        >
          <Icon name="agents" />
        </CommandButton>
        <CommandButton variant="icon" aria-label="Settings" title="Settings (⌘,)" onClick={() => open('Settings')}>
          <svg
            className="icon"
            aria-hidden="true"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          >
            <path d="M3 7h4m6 0h8M3 17h8m6 0h4" />
            <circle cx="10" cy="7" r="3" />
            <circle cx="14" cy="17" r="3" />
          </svg>
        </CommandButton>
      </>
    )
    settings.render(
      <SettingsPage title="Settings">
        <SettingsSection title="Connections">
          <SettingsRow label="ChatGPT" description={control('connection')}>
            {['login', 'check', 'cancelLogin'].map(control)}
          </SettingsRow>
          {control('quotas')}
        </SettingsSection>
        <SettingsSection title="Models">
          {control('catalog')}
          {row('model', 'Local model')}
          {row('automationModel', 'Default automation model')}
          {row('childModel', 'Home task model')}
        </SettingsSection>
        <SettingsSection title="Preferences">
          {row('textSize', 'Text size')}
          {control('permissions')}
        </SettingsSection>
        <SettingsSection title="About">
          <SettingsRow
            label="Mew"
            description="Mew is the harness for serious engineering work. Open source under the MIT license (Nuanced artwork excluded); cloud runs use Nuanced Cloud."
          >
            <small>nuanced.dev</small>
          </SettingsRow>
        </SettingsSection>
        {control('out')}
      </SettingsPage>
    )
  })
}

// Separate from the personal thread host, including its drafts, tools and attachments.
function sessionComposer(container, change, submit, recipient) {
  const root = createRoot(container)
  const none = () => {}
  return state => {
    const destination = (
      <div className="recipients" role="group" aria-label="Send to">
        {state.choices.map(({ value, label, disabled }) =>
          <CommandButton key={value} variant="embedded" aria-pressed={state.mode === value}
            disabled={state.locked || disabled} onClick={() => recipient(value)}>
            {label}
          </CommandButton>)}
      </div>
    )
    const content = <ThreadUiRoot options={{ attachments:false, skills:false, settings:[], destination }}>
      <ChatComposer preserveFocus key={state.session} chatDraft={state.text} onChatDraftChange={change}
        imageAttachments={[]} fileAttachments={[]} onImageAttachmentsChange={none} onFileAttachmentsChange={none}
        composerPlaceholder={state.placeholder} availableModels={[]} effectiveReasoningOptions={[]}
        canEditModelSelection={false} canEditReasoningSelection={false} canEditServiceTierSelection={false}
        isModelRefreshing={false} isLoggedIn hasSelectedWorkspace canSend={state.canSend}
        isStreaming={false} isSubmitPending={false} isInputLocked={state.locked}
        onSubmit={submit} onCancelStream={none} />
    </ThreadUiRoot>
    // The session owns keyboard focus once on open. Subsequent feed updates
    // must never move focus or reset a selection.
    if (state.focus) flushSync(() => root.render(content))
    else root.render(content)
  }
}

function reviewNavigation(container, pages, open) {
  const root = createRoot(container)
  const groups = [['checkpoint','spec-v2','decision-4','diff'], [...pages.keys()].slice(4)]
  return id => {
    const selected = id === 'spec-v1' ? 'spec-v2' : id
    const group = groups[1].includes(selected) ? 1 : 0
    root.render(<>
      <div className="recipients" role="group" aria-label="Review">
        {['Project','Evidence'].map((label,i) =>
          <CommandButton key={label} variant="embedded" aria-pressed={group === i}
            onClick={() => open(groups[i][0])}>{label}</CommandButton>)}
      </div>
      <div className="review-pages" role="group" aria-label="Section">
        {groups[group].map(key => <CommandButton variant="quiet" key={key} data-reference={key}
          aria-pressed={key === selected} onClick={() => open(key)}>{pages.get(key)}</CommandButton>)}
      </div>
    </>)
  }
}

window.MewUI = Object.freeze({ sessionComposer, reviewNavigation, home, mountHome, mountFile, chrome, groupSettings })
