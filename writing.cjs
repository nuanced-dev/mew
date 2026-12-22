const fs = require('node:fs')
const path = require('node:path')
function writing(dialog) {
  let file, generation = 0
  return async (action, args) => {
    if (action === 'clear') { generation++; file = undefined; return }
    if (action === 'newMarkdown') {
      const attempt = ++generation
      const choice = await dialog.showSaveDialog({ title: 'Create a new Markdown file', defaultPath: 'Untitled.md',
        filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }] })
      if (choice.canceled || attempt !== generation) return
      const target = choice.filePath
      if (!/\.(md|markdown)$/i.test(target)) throw Error()
      const fd = fs.openSync(target, 'wx', 0o600)
      try {
        const { dev, ino } = fs.fstatSync(fd)
        file = { target, original: '', dev, ino, id: crypto.randomUUID() }
        return { id: file.id, name: path.basename(target), original: '' }
      } finally { fs.closeSync(fd) }
    }
    if (action === 'openMarkdown') {
      const attempt = ++generation
      const choice = await dialog.showOpenDialog({ properties: ['openFile'],
        filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }] })
      if (choice.canceled || generation !== attempt) return
      const target = choice.filePaths[0]
      const stat = fs.lstatSync(target)
      if (!/\.(md|markdown)$/i.test(target) || !stat.isFile() || stat.size > 2000000) throw Error()
      const original = fs.readFileSync(target, 'utf8')
      file = { target, original, dev: stat.dev, ino: stat.ino, id: crypto.randomUUID() }
      return { id: file.id, name: path.basename(target), original }
    }
    if (action !== 'saveMarkdown' || !file || file.id !== args.id || args.original !== file.original) throw Error()
    if (typeof args.content !== 'string' || Buffer.byteLength(args.content) > 2000000) throw Error()
    const fd = fs.openSync(file.target, fs.constants.O_RDWR | fs.constants.O_NOFOLLOW)
    try {
      const stat = fs.fstatSync(fd)
      if (stat.dev !== file.dev || stat.ino !== file.ino ||
          fs.readFileSync(fd, 'utf8') !== file.original) throw Error()
      const data = Buffer.from(args.content)
      if (fs.writeSync(fd, data, 0, data.length, 0) !== data.length) throw Error()
      fs.ftruncateSync(fd, data.length)
      file.original = args.content
    } finally { fs.closeSync(fd) }
  }
}
module.exports = { writing }
