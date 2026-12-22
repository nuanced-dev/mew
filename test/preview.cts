const http: typeof import('node:http') = require('node:http')
const fs: typeof import('node:fs') = require('node:fs')
const path: typeof import('node:path') = require('node:path')
const read = (name:string) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8')
const files = new Map<string,[string,string | Buffer]>([
  ['/', ['text/html', read('ui/index.html').replace('<script', '<script src="fixture.js"></script><script')]],
  ['/mark.png', ['image/png', fs.readFileSync(path.join(__dirname, '../ui/mark.png'))]],
  ['/usage.js', ['text/javascript', read('ui/usage.js')]],
  ['/passages.js', ['text/javascript', read('ui/passages.js')]],
  ['/writing.js', ['text/javascript', read('ui/writing.js')]],
  ['/work.js', ['text/javascript', read('ui/work.js')]],
  ['/home.js', ['text/javascript', read('ui/home.js')]],
  ['/app.js', ['text/javascript', read('ui/app.js')]],
  ['/welcome.css', ['text/css', read('ui/welcome.css')]],
  ['/theme.css', ['text/css', read('ui/theme.css')]],
  ['/style.css', ['text/css', read('ui/style.css')]],
  ['/fixture.js', ['text/javascript', read('test/fixture.js')]]
])
module.exports = http.createServer((req, res) => {
  const file = files.get(req.url ?? '')
  if (!file) return res.writeHead(404).end()
  res.writeHead(200, { 'Content-Type': file[0] + '; charset=utf-8' }).end(file[1])
})
if (require.main === module) module.exports.listen(4178, '127.0.0.1')
