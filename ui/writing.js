const draft = $('draft')
let file, passage
click('openFile', async () => {
  if (file && draft.value !== file.original && !confirm('Discard unsaved changes?')) return
  const opened = await call('openMarkdown')
  if (!opened?.name) return
  file = opened
  draft.value = file.original
  $('filename').textContent = file.name
  $('comments').replaceChildren()
  $('saved').textContent = ''
  passage = undefined
  pane('Writing')
})
click('save', async () => {
  if (!file) return
  const content = draft.value
  try {
    await call('saveMarkdown', { original: file.original, content })
    file.original = content
    $('saved').textContent = draft.value === content ? 'Saved' : 'Unsaved changes'
  } catch {
    $('saved').textContent = 'Save failed. Check for external changes. Your draft remains open.'
  }
})
draft.oninput = () => { $('saved').textContent = 'Unsaved changes' }
function selection() {
  const from = draft.selectionStart, to = draft.selectionEnd
  if (from === to) throw Error('Select a passage in the document first.')
  return { from, to, quote: draft.value.slice(from, to) }
}
function discuss(revise) {
  if (!file) throw Error('Open a Markdown file first.')
  passage = selection()
  lastReply = undefined
  $('Writing').parentElement.classList.remove('expanded')
  $('prompt').value = revise ? 'Suggest a revision for this passage in ' + file.name +
    '. Reply with only the replacement Markdown. Do not edit the file.\n\n' + passage.quote :
    'About this passage from ' + file.name + '\n\n' +
    passage.quote.split('\n').map(line => '> ' + line).join('\n') + '\n\n'
  mode.value = 'Local'
  mode.onchange()
  $('prompt').focus()
}
click('discuss', () => discuss(false))
click('suggest', () => discuss(true))
click('replace', () => {
  if (!passage || !lastReply || draft.value.slice(passage.from, passage.to) !== passage.quote)
    throw Error('Check the selected passage and local reply first.')
  if (!confirm('Replace the passage with this local reply?\n\n' + lastReply)) return
  draft.focus()
  draft.setSelectionRange(passage.from, passage.to)
  document.execCommand('insertText', false, lastReply)
  passage = undefined
})
click('comment', () => {
  const { quote } = selection()
  if ($('note').value.trim()) element($('comments'), 'p', '“' + quote + '” — ' + $('note').value)
  $('note').value = ''
})
click('expand', () => aside.classList.toggle('expanded'))
