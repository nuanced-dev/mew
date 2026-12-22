// Local example only. The session view is in run-review.js.
interface Window { reviewCheckpointRecord?: {reference?:string, record?:unknown} }
type ExampleRun = NonNullable<ReturnType<typeof reviewProject.resolve>>['runs'][number] & {truncated?:string[]}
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

  function findings(run: ExampleRun, expected: string) {
    const issues = []
    if (run.revision !== expected) issues.push('Different revision')
    if (run.claim === 'unconfirmed') issues.push('Delivery unknown · Do not retry')
    if (run.rejected) return [...issues, 'Rejected before execution']
    for (const key of ['stdout', 'stderr'] as const) {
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
    ...runs.map(run => [run.id, run.title] as [string,string])
  ])
  const key = ['review', thread, reference].join('/')
  element(panel, 'small', 'Synthetic · Viewer · ' + thread + ' · git / delta-copy @ ' + revision.slice(0, 8))
  element(panel, 'h2', 'Git delta reconstruction')
  const warnings = []
  if (findings(runs.find(run => run.id === 'P8')!, revision).length) warnings.push('Proof unverified')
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
  let shared: ReturnType<typeof MewUI.mountFile> | undefined
  function documentPage(id:string) {
    const text = documents[id]
    content.append(editor)
    if (window.MewUI?.mountFile) {
      // A separate, immutable Docs instance keeps the user's active file untouched.
      editor.inert = true
      const deny = () => { throw Error('This snapshot is read-only.') }
      shared ??= window.MewUI.mountFile(editor, { error: report, edit: deny, annotations: deny, verify: () => false,
        recoverRange: deny, reviewed: deny, unavailable: deny,
        drafts: () => ({read: () => undefined, write: deny, afterPost: deny}) })
      shared.open({ id, key: thread + '/' + id + '.md', original: text, name:id, raw:text, versions:[], disk:text, detached:false, conflict:false, crlf:false })
    } else editor.textContent = text
    const source = element(content, 'details', '')
    element(source, 'summary', 'Markdown source')
    const snapshot = element(source, 'textarea', '')
    snapshot.setAttribute('aria-label', 'Read-only Markdown')
    snapshot.readOnly = true
    snapshot.value = text
    if (id === 'spec-v2') link(content, 'Open spec v1', 'spec-v1')
    else link(content, 'Open spec v2', 'spec-v2')
  }
  function link(parent:HTMLElement, label:string, id:string) {
    const button = element(parent, 'button', label, () => open(id))
    button.dataset.reference = id
    return button
  }
  function receipt(run: ExampleRun) {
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
    for (const name of ['stdout', 'stderr'] as const) {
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
  function open(id?:string) {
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
    } else receipt(runs.find(run => run.id === id)!)
  }
  const navigate = MewUI.reviewNavigation(tabs, pages, open)
  const entry = element($('Recent'), 'button', 'Review Git delta · Synthetic example', () => open())
  entry.id = 'openReview'
  $('runs').before(entry)

  const projectEntry = element($('Projects'), 'button', 'Git delta · Project checkpoint (synthetic)', () => open('checkpoint'))
  projectEntry.id = 'reviewCheckpoint'
})
