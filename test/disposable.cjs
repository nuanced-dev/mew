const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { home } = require('../home.cjs')

function disposable() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mew-home-')))
  const repo = path.join(root, 'Orchard')
  fs.mkdirSync(repo)
  function git(...args) {
    return execFileSync('git', args, { cwd: repo, encoding: 'utf8' })
  }
  git('init', '-q')
  fs.writeFileSync(path.join(repo, 'README.md'), 'Three pear trees')
  git('add', 'README.md')
  git('-c', 'user.name=Example', '-c', 'user.email=example@example.org', 'commit', '-qm', 'Example')
  let documentPath = path.join(repo, 'README.md')
  const edit = require('../writing.cjs').writing({
    showSaveDialog: async () => ({ filePath: documentPath = path.join(repo, 'Orchard.md') }),
    showOpenDialog: async () => ({ filePaths: [documentPath] })
  })
  let snapshot, supervisor, tool
  const fake = { time: Date.now(), approval: 1, complete: false }
  function restart() {
    supervisor?.stop()
    supervisor = home(root, {
      showOpenDialog: async () => ({ filePaths: [fake.folder || repo] }),
      showMessageBox: async () => ({ response: fake.approval })
    }, structuredClone(snapshot), data => { snapshot = structuredClone(data) }, (_, __, ___, context) => {
      if (context.unattended) fake.worker = context
      else if (context.tool) tool = context.tool
      return {
        stop() {},
        async invoke(action, options) {
          if (action === 'localStart' && fake.disconnected) throw Error()
          if (action === 'localStart') fake.started = options
          if (action === 'localCancel') return { active: false, status: 'interrupted' }
          if (context.unattended && fake.demoReport && action === 'localStart') {
            context.tool('update_automation_memory', { memory: 'Previous count was three.' })
            context.tool('report_automation_result', { outcome: 'findings', summary: 'Three pear trees found.' })
          }
          if (fake.complete) return { active: false, status: 'completed', output: 'Three pear trees' }
          return { active: true, status: 'Running', progress: 'Reading README.md…' }
        }
      }
    }, () => fake.time)
  }
  restart()
  return Object.assign(fake, { root, git, edit, restart, invoke: (...args) => supervisor.invoke(...args),
    tool: (...args) => tool(...args), close() { supervisor.stop(); fs.rmSync(root, { recursive: true }) } })
}
module.exports = { disposable }
