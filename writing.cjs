const fs = require('node:fs')
const path = require('node:path')
function writing(dialog) {
  let file
  return async (action, args) => {
    if (action === 'clear') { file = undefined; return }
    if (action === 'openMarkdown') {
      const choice = await dialog.showOpenDialog({ properties: ['openFile'],
        filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }] })
      if (choice.canceled) return
      const target = choice.filePaths[0]
      const stat = fs.lstatSync(target)
      if (!/\.(md|markdown)$/i.test(target) || !stat.isFile() || stat.size > 2000000) throw Error()
      const original = fs.readFileSync(target, 'utf8')
      file = { target, original, dev: stat.dev, ino: stat.ino }
      return { name: path.basename(target), original }
    }
    if (action !== 'saveMarkdown' || !file || args.original !== file.original) throw Error()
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
