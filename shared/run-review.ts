// The session supplies only currently readable project records and history.
// Never consult personal runs, checkout paths, drafts or local examples.
interface SessionScope { projectId: string, sessionId: string }
interface ProjectRecord {
  kind: string
  text?: string
  command: string
  runId: string
  checkpointId: string
  pin: string
  proofPath?: string
}
interface SessionProject {
  projectId: string
  revision: number
  history: {record: ProjectRecord, revision: number, expectedTarget?: string}[]
}
interface ReceiptData {
  [field: string]: unknown
  type: string
  text?: string
  seq: number
  project?: string
  steersRequested: number
}
interface RunEvent { run: string, seq: number, kind: string, created: string, actor?: string, data: ReceiptData }
interface RunState {
  projectId: string
  run: string
  checkpointId: string
  status: string
  lastConfirmed?: number
  revision?: string
  workspaceDigest?: string
  unresolved?: {step: number, seq: number}
  artifacts: {session: string, type: string, seq: number}[]
  proof?: {text: string, path: string, step: number, bytes: number, sha256: string}
}
interface SessionRoom {invitationId?: string, role: string, title: string, sessionId: string, accepted?: boolean}
interface SessionPerson {userId: string, login: string, role: string, online: boolean}
interface SessionMessage {login: string, cursor: number, sentAt: string, text: string}
interface DirectoryEntry {id: string, name: string, role: string}
interface SessionBody {
  op: string
  projectId?: string
  sessionId?: string
  checkpointId?: string
  run?: string
  text?: string
  expectedTarget?: string
  request?: {task: string, [key: string]: unknown}
  [key: string]: unknown
}
interface SessionFailure {body?: SessionBody, status?: number, unsupported?: boolean}
interface Recipient {mode: string, run?: string, checkpointId?: string, expectedTarget?: string, pin?: string}
type DraftSelection = [number, number, 'forward' | 'backward' | 'none']
interface SessionDraft {draft: string, selection?: DraftSelection, body?: SessionBody, blocked?: boolean, recipient?: Recipient}
interface SessionReply extends SessionFailure {value?: unknown, error?: boolean}
interface SessionBridge {
  postMessage(data: {close: true}): Promise<boolean>
  postMessage(data: {restore: true}): Promise<string | SessionFailure>
  postMessage(data: {snapshotText: string}): Promise<string>
  postMessage(data: Record<string, unknown>): Promise<SessionReply>
}
interface Window {
  webkit?: {messageHandlers?: {sessions?: SessionBridge}}
  mew(action: string, args?: Record<string, unknown>): Promise<SessionReply>
  restoreShared(pin: string): Promise<void>
  runReview: {
    open(...args: Parameters<typeof reviewRuns>): void
    update(...args: Parameters<typeof reviewRuns>): void
    checkoutLabel: typeof checkoutLabel
    clear(): void
  }
}

type ReviewRun = ReturnType<typeof reviewRuns>[number]
function reviewRuns(scope: SessionScope, project: SessionProject | null | undefined, states: RunState[], events: RunEvent[]) {
  if (!project || project.projectId !== scope.projectId || !scope.sessionId) return []
  const result = []
  for (const state of states) {
    const point = project.history.find(({ record }) => record.kind === 'checkpoint' &&
      record.checkpointId === state.checkpointId && record.runId === state.run)?.record
    if (!point || state.projectId !== scope.projectId) continue
    const worker = events.filter(e => e.run === state.run && e.kind === 'worker')
    const outputs = []
    for (const ref of state.artifacts) {
      if (ref.session !== scope.sessionId || ref.type !== 'output') continue
      const index = worker.findIndex(e => e.seq === ref.seq && e.data.type === 'output')
      const data = index < 0 ? undefined : worker[index].data
      const before = worker[index - 1]?.data
      const command = before?.type === 'command' && typeof before.text === 'string' && data && Number.isInteger(data.seq) &&
        before.seq === data.seq - 1 ? before.text : null
      // Classify the command only. Text printed by a program cannot grant proof status.
      const kind = /^git\s+diff(?:\s|$)/.test(command || '') ? 'Git diff' :
        /^(?:cd\s+[\w./-]+\s+&&\s+)?(?:(?:[\w./-]+\/)?rattle|lean|lake\s+env\s+lean)(?:\s|$)/.test(command || '') ? 'Proof output' : 'Command'
      outputs.push({ seq:ref.seq, data, command, kind })
    }
    result.push({ state, point, outputs })
  }
  return result
}

function streamFlags(data: ReceiptData, name: string) {
  const value = data[name]
  const flags = []
  if (typeof value !== 'string') flags.push('unavailable')
  else if (!value.length) flags.push('empty')
  if (data[name+'Truncated']) flags.push('truncated')
  if (data[name+'Redacted']) flags.push('redacted')
  if (typeof data[name+'Truncated'] !== 'boolean' || typeof data[name+'Redacted'] !== 'boolean') flags.push('completeness unknown')
  return flags
}

// A snapshot identifies file bytes at one confirmed output, never a verdict.
async function checkSnapshot({ state, point, outputs }: ReviewRun) {
  const proof = state.proof
  if (!proof) return 'Unavailable'
  if (state.unresolved || !point.proofPath || point.proofPath !== proof.path ||
      typeof point.pin !== 'string' || !validRevision(state.revision) || point.pin.split('@')[1] !== state.revision ||
      !Number.isSafeInteger(proof.step) || proof.step < 1 ||
      outputs.at(-1)?.data?.seq !== proof.step) return 'Checkpoint or output mismatch'
  if (typeof proof.text !== 'string' || !proof.text || proof.text.length > 16384 ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ud800-\udfff]/u.test(proof.text)) return 'Invalid text or size'
  const bytes = new TextEncoder().encode(proof.text)
  if (bytes.length > 16384 || bytes.length !== proof.bytes) return 'Invalid byte count'
  try {
    let hex
    if (globalThis.crypto?.subtle) {
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
      hex = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
    } else {
      // Bundled WKWebView documents can lack a secure Web Crypto context.
      const bridge = (globalThis as typeof globalThis & Pick<Window, 'webkit'>).webkit?.messageHandlers?.sessions
      hex = await bridge?.postMessage({ snapshotText:proof.text })
      if (typeof hex !== 'string' || !/^[a-f0-9]{64}$/.test(hex)) return 'Digest check unavailable'
    }
    return hex === proof.sha256 ? null : 'Digest mismatch'
  } catch {
    return 'Digest check unavailable'
  }
}

function validRevision(revision: unknown) {
  return typeof revision === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(revision)
}

function checkoutLabel(revision: unknown) {
  return validRevision(revision) ? 'Checkout · ' + revision : 'Checkout revision unavailable'
}

if (typeof module !== 'undefined') module.exports = { reviewRuns, streamFlags, checkSnapshot, checkoutLabel }
else window.addEventListener('DOMContentLoaded', () => {
  function element(parent: HTMLElement, tag: string, text: string, click?: () => void) {
    const item = document.createElement(tag)
    item.textContent = text
    if (click) item.onclick = click
    parent.append(item)
    return item
  }
  const mobile = !!window.webkit?.messageHandlers?.sessions
  const panel = element(mobile ? document.getElementById('sessions')! : aside, 'section', '')
  function back() {
    panel.hidden = true
    panel.parentElement!.classList.remove('reviewing')
    document.getElementById('reviewSource')!.focus()
  }
  function header() {
    if (!mobile) return
    const bar = element(panel, 'div', '')
    bar.className = 'review-back'
    element(bar, 'button', 'Back to session', back)
  }
  panel.id = 'RunReview'
  panel.hidden = true
  let signature: string | undefined
  function stream(parent: HTMLElement, data: ReceiptData, name: string) {
    const value = data[name]
    const flags = streamFlags(data, name)
    const incomplete = flags.some(flag => flag !== 'empty')
    const title = element(parent, 'small', name + ' · ' + (flags.join(' · ') || 'complete') +
      (incomplete ? ' · Full stream unavailable' : ''))
    if (incomplete) title.dataset.tone = 'warn'
    if (typeof value === 'string' && value.length) {
      const excerpt = element(parent, 'pre', value)
      excerpt.dataset.stream = name
      excerpt.tabIndex = 0
      excerpt.setAttribute('aria-label', name)
    }
  }
  function receipt(parent: HTMLElement, { seq, data, command, kind }: ReviewRun['outputs'][number]) {
    const row = element(parent, 'details', '')
    const code = Number.isInteger(data?.exitCode) ? data?.exitCode : 'unknown'
    const warnings = data ? ['stdout', 'stderr'].flatMap(name =>
      streamFlags(data, name).filter(flag => flag !== 'empty').map(flag => name + ' ' + flag)) : ['receipt unavailable']
    const label = element(row, 'summary', [kind, 'Event ' + seq, 'Exit ' + code, ...warnings].join(' · '))
    if (warnings.length || code !== 0) label.dataset.tone = 'warn'
    if (!data) return element(row, 'p', 'Output event unavailable in this session.')
    element(row, 'pre', command || 'Command unavailable')
    if (data.reconciled) element(row, 'small', 'Recovered receipt')
    if (data.signal) element(row, 'small', 'Signal · ' + data.signal)
    stream(row, data, 'stdout')
    stream(row, data, 'stderr')
    if (typeof data.stdout === 'string' || typeof data.stderr === 'string') {
      const exact = element(row, 'details', '')
      element(exact, 'summary', 'Whitespace and line endings')
      element(exact, 'pre', JSON.stringify({stdout:data.stdout, stderr:data.stderr}, null, 2))
    }
  }
  async function snapshot(box: HTMLElement, run: ReviewRun) {
    const label = element(box, 'small', 'Checking proof file…')
    const issue = await checkSnapshot(run)
    // Access changes and later refreshes can remove the row during hashing.
    if (!label.isConnected) return
    if (issue) {
      label.textContent = 'Proof file · ' + issue
      if (run.state.proof) label.dataset.tone = 'warn'
      return
    }
    const proof = run.state.proof!
    const row = document.createElement('details')
    label.replaceWith(row)
    element(row, 'summary', 'Proof file · ' + proof.path + ' · Step ' + proof.step + ' · Event ' + run.outputs.at(-1)!.seq)
    element(row, 'p', 'Verdict unavailable. This file may predate the command or accompany a failure.')
    element(row, 'small', proof.bytes + ' bytes · SHA-256 ' + proof.sha256)
    element(row, 'pre', proof.text)
  }
  function draw(...[scope, project, states, events]: Parameters<typeof reviewRuns>) {
    if (panel.hidden) {
      signature = undefined
      panel.replaceChildren()
      return
    }
    const runs = reviewRuns(scope, project, states, events)
    const latest = (kind: string) => project?.projectId === scope.projectId
      ? project.history.findLast(item => item.record.kind === kind) : undefined
    const goal = latest('goal'), decision = latest('decision')
    const next = JSON.stringify([scope, goal, decision, runs])
    if (signature === next) return
    signature = next
    panel.replaceChildren()
    header()
    element(panel, 'small', 'Shared session · Recent runs · Read only')
    element(panel, 'h2', goal?.record.text || 'Project goal unavailable')
    element(panel, 'p', decision ? 'Decision · Revision ' + decision.revision + ' · ' + decision.record.text : 'Decision unavailable')
    if (!runs.length) element(panel, 'p', 'Run receipts, Git diff and proof output unavailable for this session.')
    for (const {state, point, outputs} of runs) {
      const box = element(panel, 'article', '')
      element(box, 'h3', 'Run ' + state.run.slice(0,8) + ' · ' + state.status)
      const [repository, pin] = point.pin.split('@')
      element(box, 'small', 'Repository · ' + repository)
      const checkout = element(box, 'code', checkoutLabel(state.revision))
      if (!validRevision(state.revision)) checkout.dataset.tone = 'warn'
      else if (pin !== state.revision) element(box, 'p', 'Requested revision · ' + pin).dataset.tone = 'warn'
      element(box, 'small', 'Checkpoint ' + point.checkpointId)
      if (state.workspaceDigest) element(box, 'small', 'Workspace digest · ' + state.workspaceDigest)
      if (state.unresolved) {
        element(box, 'p', 'Step ' + state.unresolved!.step +
          ' unconfirmed. Check effects before retrying.').dataset.tone = 'warn'
        const command = events.find(e => e.run === state.run && e.seq === state.unresolved!.seq &&
          e.kind === 'worker' && e.data.type === 'command' && e.data.seq === state.unresolved!.step)
        element(box, 'pre', command?.data.text || 'Command unavailable')
      }
      snapshot(box, { state, point, outputs })
      if (!outputs.length) element(box, 'p', 'Command receipts unavailable')
      for (const output of outputs) receipt(box, output)
      for (const kind of ['Git diff','Proof output']) {
        if (!outputs.some(o => o.kind === kind && (kind === 'Git diff' ? o.data?.stdout : o.data?.stdout || o.data?.stderr)))
          element(box, 'small', (kind === 'Proof output' ? 'Proof command output' : kind) + ' unavailable')
      }
    }
    element(panel, 'p', 'Proof scope, verdict and cost unavailable. Exit status alone does not verify a proof.')
  }
  window.runReview = {
    checkoutLabel,
    open(...args) {
      if (mobile) {
        panel.parentElement!.classList.add('reviewing')
        panel.hidden = false
      } else {
        pane('RunReview')
        $('title').textContent = 'Review'
      }
      draw(...args)
      if (mobile) {
        panel.scrollTop = 0
        panel.querySelector<HTMLElement>('.review-back button')!.focus()
      }
    },
    update:draw,
    clear() {
      signature = undefined
      panel.replaceChildren()
      if (!panel.hidden) header()
      if (!panel.hidden) element(panel, 'p', 'Review unavailable. Reconnect to check access.')
    }
  }
})
