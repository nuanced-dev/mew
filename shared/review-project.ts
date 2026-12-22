// Versioned public example. Session and worker identities never own evidence.
const reviewProject = (() => {
  const revision = '19ac02f6b8d149b67a47fe87d2669ac3ea6f512c'
  const base = '7b99f03c73b275770773fd08f02dd84492d34e17'
  const thread = 'delta-17'
  const documents: Record<string,string> = {
    'spec-v1': '# Reconstruct a delta\nCopy a range of bytes at the specified offset.\n## Open question\nCan a copy read bytes already written to the result?',
    'spec-v2': '# Reconstruct a delta\nFor decoded COPY and INSERT, copy each range from the **immutable base**. Append literals directly to the result.\n## Bounds\nReject a copy if its end exceeds the base length. Assume decoded instructions and natural-number offsets.\n## Example\nFor base `abcd`, copy (0, 3) then (1, 2) to produce `abcbc`.',
    'decision-4': '# Read only from the base\n**Accepted by Lee · D4 · Spec v2**\nTwo ranges may overlap in the base. Reading from the growing result would give a different meaning to an offset and invalidate the bounds argument.\nKeep wire decoding outside this claim.'
  }
  const patch = `--- a/reconstruct.py
+++ b/reconstruct.py
@@ -8,2 +8,4 @@
     end = offset + length
-    result.extend(result[offset:end])
+    if end > len(base):
+        raise InvalidCopy()
+    result.extend(base[offset:end])`
  const runs = [
    { id: 'T12', title: 'Tests', tool: 'Python 3.12', command: 'python -m unittest tests.test_copy', revision,
      claim: 'passed', exit: 0, stdout: 'overlap: abcbc  \n', stderr: '...\n----------------------------------------------------------------------\nRan 3 tests in 0.002s\n\nOK\n',
      tests: ['Overlapping base ranges', 'Copy ends at boundary', 'Copy exceeds base'], elapsed: '2 ms' },
    { id: 'P8', title: 'Proof', tool: 'Lean 4.12', command: 'lake env lean Copy.lean', revision,
      claim: 'passed', exit: 0, stdout: null, stderr: '', cost: null },
    { id: 'T11', title: 'Earlier tests', tool: 'Python 3.12', command: 'python -m unittest tests.test_copy', revision: base,
      claim: 'passed', exit: 1, stdout: '', stderr: 'FAIL: test_overlap\nAssertionError: b"" != b"abcbc"\n', elapsed: '4 ms' },
    { id: 'M4', title: 'Failed mutant', tool: 'Node 26', command: 'node test/replay.cjs mutant', revision,
      claim: 'failed', exit: 1, stdout: '', stderr: 'Mismatch at byte 3: expected abcbc, received abcab\n' },
    { id: 'A9', title: 'Unconfirmed', command: 'compare decoded cases with compiled Git', revision,
      claim: 'unconfirmed', requestId: 'delta-17-compare-9', exit: null, stdout: null, stderr: null },
    { id: 'M3', title: 'Denied edit', command: 'apply change to reconstruct.py', revision,
      rejected: true, reason: 'Viewer lacks write permission. No change applied.' }
  ]

  const projectId = '00000000-0000-4000-8000-000000000017'
  const checkpoint = {
    projectId, id: 'checkpoint-4', branch: 'delta-copy', revision, base,
    goal: 'Check exact bytes, length and termination for decoded COPY and INSERT.',
    spec: 'spec-v2', decision: 'decision-4', receipts: runs.map(run => run.id),
    scope: 'Immutable base, decoded instructions and natural offsets. No proof of wire decoding, Git C code or this implementation.',
    unresolved: [
      'Recover P8 stdout and a proof artifact. No Rattle claim is verified.',
      'Reconcile A9 by request ID before any retry. Compiled Git comparison is unknown.',
      'Keep the M4 byte mismatch as a regression case.'
    ],
    vector: { expected: 'abcbc', observed: [97, 98, 99, 98, 99], mutation: [97, 98] },
    replay: ['node test/replay.cjs', 'node test/replay.cjs mutant']
  }
  const reference = [projectId, checkpoint.id, revision, checkpoint.spec, checkpoint.decision].join('/')
  function resolve(project: string, pointer: string) {
    if (project !== projectId || pointer !== reference) return null
    return { checkpoint, documents, patch, runs }
  }
  // Only this reviewed public snapshot is approved for display. Never interpret
  // untrusted receipt content, paths, or inline commands from a session.
  function restore(saved: {reference?:string, record?:unknown}) {
    if (saved?.reference !== reference || JSON.stringify(saved.record) !== JSON.stringify(resolve(projectId, reference))) return null
    return resolve(projectId, reference)
  }
  return { projectId, reference, resolve, restore, thread }
})()
if (typeof module !== 'undefined' && module.exports) module.exports = reviewProject
