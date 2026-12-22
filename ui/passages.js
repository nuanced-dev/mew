function anchorDocument(source) {
  return source.replaceAll('\r\n', '\n')
}

// Only move a selection if its text or the surrounding passage identifies it uniquely.
function carryPassage(source, { from, to }, draftText) {
  const original = anchorDocument(source)
  const current = anchorDocument(draftText)
  const quote = original.substring(from, to)
  const found = start => ({ status: 'found', span: { from: start, to: start + quote.length } })
  if (original === current) return found(from)
  if (!quote || !current.includes(quote)) return { status: 'missing' }
  for (const radius of [0, 8, 24, 64]) {
    const left = Math.max(0, from - radius)
    const excerpt = original.substring(left, to + radius)
    const position = current.indexOf(excerpt)
    if (position >= 0 && position === current.lastIndexOf(excerpt) &&
        original.indexOf(excerpt) === original.lastIndexOf(excerpt))
      return found(position + from - left)
  }
  return { status: 'ambiguous' }
}
