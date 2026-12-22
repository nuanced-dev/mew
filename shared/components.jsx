import { createRoot } from 'react-dom/client'
import { createPortal, flushSync } from 'react-dom'
import { useLayoutEffect, useRef, useState } from 'react'
import {
  HomeThreads,
  ThreadUiRoot,
  ChatComposer,
  BackToHome,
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
        aria-label="Writing"
        aria-controls="Writing"
        title="Writing"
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
  const paint = ({ title, cloud, models, reasoning, needsConnection }) => {
    const selected = adapter.target()
    container.toggleAttribute('data-home', selected.workspaceId === home.workspaceId)
    const current = selection.current()
    if (current.workspaceId !== selected.workspaceId || current.threadId !== selected.threadId)
      selection.select(selected)
    const composer = {
      attachments: false,
      skills: false,
      diagrams: false,
      allowFollowUp: !cloud,
      allowQuestionDismiss: false,
      placeholder: needsConnection
        ? 'Connect ChatGPT in Settings for local work'
        : cloud
          ? 'Message cloud worker…'
          : 'Message…',
      settings: cloud || !models ? [] : reasoning ? ['model', 'reasoning'] : ['model'],
      destination:
        selected.workspaceId !== home.workspaceId || needsConnection ? (
          <>
            {selected.workspaceId !== home.workspaceId && (
              <>
                <span title={title}>{title}</span>
                <BackToHome className="icon-button home-return" onClick={() => adapter.navigate(home)} />
              </>
            )}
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
        composer={composer}
        openThread={adapter.navigate}
      />
      </>
    )
  }
  return { paint, current: selection.current }
}

function mountFile(container, store) {
  const root = createRoot(container, { onUncaughtError: store.error })
  const history = createEditorHistory()
  let current,
    fileId,
    text = '',
    threads = []
  const view = () => {
    const node = container.querySelector('.cm-editor')
    if (!node) throw Error('Open a document first.')
    return EditorView.findFromDOM(node)
  }
  function persist(next) {
    threads = next
    store.annotations(threads)
    paint()
  }
  function paint() {
    const owner = current
    function assertCurrent() {
      if (!owner || owner !== current) throw Error('The document changed. Select the passage again.')
    }
    function change(id, apply) {
      assertCurrent()
      persist(
        threads.map(t =>
          t.id === id ? { ...t, ...apply(t), updatedAt: new Date().toISOString(), version: t.version + 1 } : t
        )
      )
    }
    const suggestions = {
      list: threads,
      onCreate: async (range, message) => {
        assertCurrent()
        if (range.content !== text || range.from < 0 || range.to > text.length || range.to <= range.from)
          throw Error('Select the passage again.')
        const id = crypto.randomUUID(),
          at = new Date().toISOString()
        const anchor = captureAnchor(text, range, id)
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
        ])
        return id
      },
      onReply: async (id, message) => {
        change(id, t => ({
          messages: [...t.messages, { from: 'user', text: message, at: new Date().toISOString() }]
        }))
        return true
      },
      onComplete: id => change(id, () => ({ status: 'completed' })),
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
          text = next
          const spans = new Map(ranges.map(r => [r.threadId, r]))
          threads = threads.map(t => {
            const span = spans.get(t.id)
            if (!span) return t
            const anchor = span.gone ? { ...t.anchor, gone: true } : captureAnchor(text, span, t.id)
            return { ...t, quote: span.gone ? t.quote : anchor.text, anchor }
          })
          store.edit(threads)
        }}
      />
    )
  }
  return {
    open(file) {
      current = file.id
      fileId = file.key
      text = file.draft ?? file.original
      threads = file.review?.annotations ?? []
      flushSync(paint)
    },
    suggest(passage, range) {
      if (threads.some(t => t.id === passage.id)) return
      const anchor = captureAnchor(text, range, passage.id)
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
      open && !expanded ? createPortal(<HomeDivider close={close} stackBelow={650} />, split.parentElement) : null
    )
    heading.render(
      open
        ? createPortal(
            <BesideToolbar title={title} expanded={expanded} expand={expand} close={close}>
              <CommandButton
                variant="quiet"
                id="fileToggle"
                aria-expanded={menuOpen}
                aria-controls="fileMenu"
                onClick={menu}
              >
                File
              </CommandButton>
              <Control node={actions} />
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
    root.render(<ThreadUiRoot options={{ attachments:false, skills:false, settings:[], destination }}>
      <ChatComposer key={state.session} chatDraft={state.text} onChatDraftChange={change}
        imageAttachments={[]} fileAttachments={[]} onImageAttachmentsChange={none} onFileAttachmentsChange={none}
        composerPlaceholder={state.placeholder} availableModels={[]} effectiveReasoningOptions={[]}
        canEditModelSelection={false} canEditReasoningSelection={false} canEditServiceTierSelection={false}
        isModelRefreshing={false} isLoggedIn hasSelectedWorkspace canSend={state.canSend}
        isStreaming={false} isSubmitPending={false} isInputLocked={state.locked}
        onSubmit={submit} onCancelStream={none} />
    </ThreadUiRoot>)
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
