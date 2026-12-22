// The example is separate from the permission-scoped session view below.
if (typeof window !== 'undefined') window.addEventListener('DOMContentLoaded', () => {
  const project = reviewProject
  const { projectId, reference, thread } = project
  const stored = typeof window !== 'undefined' && window.reviewCheckpointRecord
  const snapshot = stored ? project.restore(stored) : project.resolve(projectId, reference)
  if (!snapshot) {
    element($('Projects'), 'p', 'Project checkpoint unavailable. Verify the pinned source.')
    return
  }
  const { checkpoint, documents, patch, runs } = snapshot
  const { revision, base } = checkpoint

  function findings(run, expected) {
    const issues = []
    if (run.revision !== expected) issues.push('Different revision')
    if (run.claim === 'unconfirmed') issues.push('Delivery unknown · Do not retry')
    if (run.rejected) return [...issues, 'Rejected before execution']
    for (const key of ['stdout', 'stderr']) {
      if (typeof run[key] !== 'string') issues.push('Missing ' + key)
      if (run.truncated?.includes(key)) issues.push('Truncated ' + key)
    }
    if (!Number.isInteger(run.exit)) issues.push('Missing exit status')
    else if (run.exit !== 0) issues.push(run.claim === 'passed' ? 'Conflict with exit status' : 'Failed')
    else if (run.claim === 'failed') issues.push('Conflict with exit status')
    return issues
  }
  const panel = element(aside, 'section', '')
  panel.id = 'Review'
  panel.hidden = true
  const pages = new Map([
    ['checkpoint', 'Takeover'], ['spec-v2', 'Spec v2'], ['decision-4', 'Decision D4'], ['diff', 'Diff'],
    ...runs.map(run => [run.id, run.title])
  ])
  const key = ['review', thread, reference].join('/')
  element(panel, 'small', 'Synthetic · Viewer · ' + thread + ' · git / delta-copy @ ' + revision.slice(0, 8))
  element(panel, 'h2', 'Git delta reconstruction')
  const warnings = []
  if (findings(runs.find(run => run.id === 'P8'), revision).length) warnings.push('Proof unverified')
  if (runs.some(run => findings(run, revision).includes('Conflict with exit status'))) warnings.push('Earlier results conflict')
  element(panel, 'p', warnings.join(' · ')).dataset.tone = 'warn'
  const tabs = element(panel, 'div', '')
  tabs.className = 'tools'
  const content = element(panel, 'article', '')
  const editor = document.createElement('div')
  content.setAttribute('aria-live', 'polite')
  editor.id = 'reviewEditor'
  function takeover() {
    element(content, 'h2', 'Sam → Lee · Checkpoint 4')
    element(content, 'p', 'Sam left after Lee accepted D4. Lee resumes on replacement worker W2. W1 is offline.')
    element(content, 'strong', checkpoint.goal)
    element(content, 'p', checkpoint.scope)
    element(content, 'small', 'Synthetic source · ' + checkpoint.branch + ' @ ' + revision)
    element(content, 'h3', 'Still open')
    const list = element(content, 'ul', '')
    for (const item of checkpoint.unresolved) element(list, 'li', item)
    element(content, 'h3', 'Fresh checkout · Node 26')
    element(content, 'pre', checkpoint.replay.join('\n'))
    element(content, 'p', 'Fixture replay only. Expect exit 0 then 1. No Git or Rattle execution. Dollar cost and verified functionality per dollar are unknown.')
    link(content, 'Open decision D4', checkpoint.decision)
  }
  let shared
  function documentPage(id) {
    const text = documents[id]
    content.append(editor)
    if (window.MewUI?.mountFile) {
      // A separate, immutable Docs instance keeps the user's active file untouched.
      editor.inert = true
      const deny = () => { throw Error('This snapshot is read-only.') }
      shared ??= window.MewUI.mountFile(editor, { error: report, edit: deny, annotations: deny, verify: () => false })
      shared.open({ id, key: thread + '/' + id + '.md', original: text })
    } else renderMarkdown(editor, text)
    const source = element(content, 'details', '')
    element(source, 'summary', 'Markdown source')
    const snapshot = element(source, 'textarea', '')
    snapshot.setAttribute('aria-label', 'Read-only Markdown')
    snapshot.readOnly = true
    snapshot.value = text
    if (id === 'spec-v2') link(content, 'Open spec v1', 'spec-v1')
    else link(content, 'Open spec v2', 'spec-v2')
  }
  function link(parent, label, id) {
    const button = element(parent, 'button', label, () => open(id))
    button.dataset.reference = id
    return button
  }
  function receipt(run) {
    const issues = findings(run, revision)
    element(content, 'h2', run.id + ' · ' + run.title)
    if (issues.length) element(content, 'strong', issues.join(' · ')).dataset.tone = 'error'
    if (run.rejected) {
      element(content, 'p', run.reason)
      element(content, 'pre', run.command)
      element(content, 'p', 'Exit and streams unavailable because the request never ran.')
      element(content, 'small', 'Fixture policy · ' + run.revision)
      return
    }
    if (run.requestId) element(content, 'p', 'Reconcile request ' + run.requestId + ' before retrying. No receipt confirms execution.')
    element(content, 'p', 'Reported ' + run.claim + ' · Exit ' + (run.exit ?? 'unknown'))
    element(content, 'small', 'Fixture duration ' + (run.elapsed || 'unknown') + ' · Dollar cost unknown')
    if (run.id === 'P8') {
      element(content, 'p', 'Unverified. Exit 0 cannot establish the claim without the missing transcript. No proof artifact supplied.')
      element(content, 'h3', 'Claimed scope')
      element(content, 'p', 'For decoded copies with natural offsets and lengths in bounds, appending a slice of an immutable base preserves its bytes. Excludes wire decoding, the Python implementation and Git’s C code.')
    }
    for (const test of run.tests || []) element(content, 'div', 'Reported pass · ' + test)
    element(content, 'small', run.requestId ? 'Requested operation · command unknown' : 'Command')
    element(content, 'pre', run.command)
    for (const name of ['stdout', 'stderr']) {
      const stream = run[name]
      element(content, 'small', name + ' · ' + (stream == null ? 'missing' : stream === '' ? 'captured empty' :
        run.truncated?.includes(name) ? 'truncated' : 'complete'))
      if (stream) element(content, 'pre', stream).dataset.stream = name
    }
    const exact = element(content, 'details', '')
    element(exact, 'summary', 'Show whitespace and line endings')
    element(exact, 'pre', JSON.stringify({ stdout: run.stdout, stderr: run.stderr }, null, 2))
    element(content, 'small', 'Fixture runner · ' + (run.tool || 'Toolchain unknown') + ' · ' + run.revision)
  }
  function open(id) {
    if (!id) id = sessionStorage.getItem(key) || 'checkpoint'
    pane('Review')
    aside.scrollTop = 0
    content.replaceChildren()
    navigate(id)
    panel.scrollTop = 0
    if (!pages.has(id) && id !== 'spec-v1') {
      element(content, 'p', 'Reference unavailable. Select a snapshot above.')
      return
    }
    sessionStorage.setItem(key, id)

    if (id === 'spec-v1') element(content, 'small', 'Historical · Spec v1 · Superseded by v2')
    if (id === 'checkpoint') takeover()
    else if (Object.hasOwn(documents, id)) documentPage(id)
    else if (id === 'diff') {
      element(content, 'h2', 'reconstruct.py')
      element(content, 'small', base + ' → ' + revision)
      const block = element(content, 'pre', '')
      for (const line of patch.split('\n')) {
        const row = element(block, 'div', line)
        if (line.startsWith('+')) row.dataset.tone = 'success'
        if (line.startsWith('-')) row.dataset.tone = 'error'
      }
    } else receipt(runs.find(run => run.id === id))
  }
  const navigate = MewUI.reviewNavigation(tabs, pages, open)
  const entry = element($('Recent'), 'button', 'Review Git delta · Synthetic example', () => open())
  entry.id = 'openReview'
  $('runs').before(entry)

  const projectEntry = element($('Projects'), 'button', 'Git delta · Project checkpoint (synthetic)', () => open('checkpoint'))
  projectEntry.id = 'reviewCheckpoint'
})

// The session supplies only currently readable project records and history.
// Never consult personal runs, checkout paths, drafts or the example above.
function reviewRuns(scope, project, states, events) {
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
      const data = worker[index]?.data
      const before = worker[index - 1]?.data
      const command = before?.type === 'command' && typeof before.text === 'string' && Number.isInteger(data.seq) &&
        before.seq === data.seq - 1 ? before.text : null
      // Classify the command only. Text printed by a program cannot grant proof status.
      const kind = /^git\s+diff(?:\s|$)/.test(command) ? 'Git diff' :
        /^(?:cd\s+[\w./-]+\s+&&\s+)?(?:(?:[\w./-]+\/)?rattle|lean|lake\s+env\s+lean)(?:\s|$)/.test(command) ? 'Proof output' : 'Command'
      outputs.push({ seq:ref.seq, data, command, kind })
    }
    result.push({ state, point, outputs })
  }
  return result
}

function streamFlags(data, name) {
  const value = data[name]
  const flags = []
  if (typeof value !== 'string') flags.push('unavailable')
  else if (!value.length) flags.push('empty')
  if (data[name+'Truncated']) flags.push('truncated')
  if (data[name+'Redacted']) flags.push('redacted')
  if (data[name+'Truncated'] == null || data[name+'Redacted'] == null) flags.push('completeness unknown')
  return flags
}

if (typeof module !== 'undefined') module.exports = { reviewRuns, streamFlags }
else window.addEventListener('DOMContentLoaded', () => {
  const panel = element(aside, 'section', '')
  panel.id = 'RunReview'
  panel.hidden = true
  let signature
  function stream(parent, data, name) {
    const value = data[name]
    const flags = streamFlags(data, name)
    const title = element(parent, 'small', name + ' · ' + (flags.join(' · ') || 'captured'))
    if (flags.some(flag => flag !== 'empty')) title.dataset.tone = 'warn'
    if (typeof value === 'string' && value.length) {
      element(parent, 'pre', value).dataset.stream = name
    }
  }
  function receipt(parent, { seq, data, command, kind }) {
    const row = element(parent, 'details', '')
    const code = Number.isInteger(data?.exitCode) ? data.exitCode : 'unknown'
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
  function draw(scope, project, states, events) {
    if (panel.hidden) return
    const runs = reviewRuns(scope, project, states, events)
    const latest = kind => project?.projectId === scope.projectId &&
      project.history.findLast(item => item.record.kind === kind)
    const goal = latest('goal'), decision = latest('decision')
    const next = JSON.stringify([scope, goal, decision, runs])
    if (signature === next) return
    signature = next
    panel.replaceChildren()
    element(panel, 'small', 'Shared session · Recent runs · Read only')
    element(panel, 'h2', goal?.record.text || 'Project goal unavailable')
    element(panel, 'p', decision ? 'Decision · Revision ' + decision.revision + ' · ' + decision.record.text : 'Decision unavailable')
    if (!runs.length) element(panel, 'p', 'Run receipts, Git diff and proof output unavailable for this session.')
    for (const {state, point, outputs} of runs) {
      const box = element(panel, 'article', '')
      element(box, 'h3', 'Run ' + state.run.slice(0,8) + ' · ' + state.status)
      element(box, 'code', point.pin)
      element(box, 'small', 'Checkpoint ' + point.checkpointId)
      if (state.workspaceDigest) element(box, 'small', 'Workspace digest · ' + state.workspaceDigest)
      if (!state.revision || state.revision !== point.pin.split('@')[1])
        element(box, 'p', state.revision ? 'Checkout differs from pin · ' + state.revision : 'Checkout revision unavailable').dataset.tone = 'warn'
      if (state.unresolved) {
        element(box, 'p', 'Step ' + state.unresolved.step +
          ' unconfirmed. Check effects before retrying.').dataset.tone = 'warn'
        const command = events.find(e => e.run === state.run && e.seq === state.unresolved.seq &&
          e.kind === 'worker' && e.data.type === 'command' && e.data.seq === state.unresolved.step)
        element(box, 'pre', command?.data.text || 'Command unavailable')
      }
      if (!outputs.length) element(box, 'p', 'Command receipts unavailable')
      for (const output of outputs) receipt(box, output)
      for (const kind of ['Git diff','Proof output']) {
        if (!outputs.some(o => o.kind === kind && (kind === 'Git diff' ? o.data.stdout : o.data.stdout || o.data.stderr)))
          element(box, 'small', kind + ' unavailable')
      }
    }
    element(panel, 'p', 'Proof scope, verdict and cost unavailable. Exit status alone does not verify a proof.')
  }
  window.runReview = {
    open(...args) {
      pane('RunReview')
      $('title').textContent = 'Review'
      draw(...args)
    },
    update:draw,
    clear() {
      signature = undefined
      panel.replaceChildren()
      if (!panel.hidden) element(panel, 'p', 'Review unavailable. Reconnect to check access.')
    }
  }
})
