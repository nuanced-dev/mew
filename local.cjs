const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')

function local(root, dialog) {
  const home = path.join(root, 'codex')
  const scratch = path.join(root, 'Home')
  for (const dir of [home, scratch]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const env = {
    HOME: process.env.HOME, CODEX_HOME: home, TMPDIR: process.env.TMPDIR,
    PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:' + process.env.PATH
  }
  let folder = scratch
  let child
  let output = ''
  let status = 'Idle'
  let conversation = ''
  function stop() {
    child?.kill()
    child = undefined
    folder = scratch
    conversation = output = ''
    status = 'Idle'
  }
  async function invoke(action, { prompt, model } = {}) {
    if (action === 'localCancel') {
      child?.kill()
      child = undefined
      status = 'Cancelled'
    } else if (action === 'localFolder' && !child) {
      const choice = await dialog.showOpenDialog({ properties: ['openDirectory'] })
      if (!choice.canceled && !child) {
        stop()
        folder = choice.filePaths[0]
      }
    } else if (['localLogin', 'localStart', 'localCheck'].includes(action) && !child) {
      const task = action === 'localStart'
      const check = action === 'localCheck'
      if (task && (!prompt?.trim() || (model && !/^[\w.-]+$/.test(model)))) throw Error()
      const args = task ? ['exec', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config',
        '--sandbox', 'read-only', ...(model ? ['--model', model] : []), '-'] :
        ['login', ...(check ? ['status'] : [])]
      output = ''
      status = task ? 'Running' : check ? 'Checking' : 'Finish ChatGPT login in your browser'
      const proc = child = spawn('codex', ['-c', 'cli_auth_credentials_store="keyring"', ...args],
        { env, cwd: task ? folder : scratch, stdio: ['pipe', 'pipe', 'ignore'] })
      proc.stdin.on('error', () => {})
      proc.stdin.end(task ? conversation + '\nUser: ' + prompt : '')
      proc.stdout.setEncoding('utf8').on('data', data => {
        if (proc === child && task) output += data
      })
      proc.on('error', () => {
        if (proc === child) { child = undefined; status = 'Install Codex CLI to continue' }
      })
      proc.on('close', code => {
        if (proc !== child) return
        child = undefined
        status = code ? 'Codex failed. Check login and model.' : task ? 'Completed' : 'Connected'
        if (task && !code) conversation = (conversation + '\nUser: ' + prompt + '\nAssistant: ' + output).slice(-24000)
      })
    }
    return { project: path.basename(folder), output, status, active: !!child }
  }
  return { invoke, stop }
}
module.exports = { local }
