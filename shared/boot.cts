const fs: typeof import('node:fs') = require('node:fs'),
  path: typeof import('node:path') = require('node:path')
const { app }: typeof import('electron') = require('electron')
const pkg = require('./package.json')
const verify = process.argv.includes('--verify-shared')
if (!pkg.localOnly && process.argv.includes('--local-sessions')) {
  console.error('Local session checks require a local build.')
  app.exit(4)
  process.exit(4)
}
if (verify) {
  app.setActivationPolicy('prohibited')
  process.on('uncaughtException', e => {
    console.error(e.message)
    app.exit(4)
  })
  const directory = fs.mkdtempSync(path.join(process.env.TMPDIR ?? app.getPath('temp'), 'mew-check-'))
  app.setPath('appData', directory)
  app.setPath('sessionData', directory)
  const violations: string[] = []
  app.once('browser-window-created', (_, w) => {
    w.webContents.on('console-message', details => {
      if (details.level === 'error' || /Content Security Policy/i.test(details.message))
        violations.push(details.message.slice(0, 100))
    })
    w.webContents.once('did-finish-load', async () => {
      const result: Record<string, boolean> = await w.webContents.executeJavaScript(`(async()=>({
        preload:typeof window.mew==='function',
        startup:!document.getElementById('welcome').hidden,
        mode:location.href==='mew-ui://renderer/index.html',
        signedOut:(await window.mew('state')).value.connected===false,
        readyToSignIn:!document.getElementById('sign').hidden&&document.getElementById('tryAgain').hidden,
        isolated:typeof require==='undefined',
        renderer:typeof window.MewUI?.mountHome==='function' && typeof MewUI.mountFile==='function',
        styles:[...document.styleSheets].some(s=>s.href?.endsWith('/components.css')&&s.cssRules.length>0),
        noFallback:!document.getElementById('composer') && !document.querySelector('textarea#draft'),
        nonce:document.querySelector('meta[name="editor-nonce"]').content.length===32,
        sessions:typeof window.MewUI?.sessionComposer==='function'&&typeof window.restoreShared==='function'&&
          !!document.getElementById('openSessions')&&!!document.querySelector('#sessions[hidden]')&&
          [...document.styleSheets].some(s=>s.href?.endsWith('/sessions.css')&&s.cssRules.length>0),
        sessionDirectory:(await window.mew('sessionDirectory')).value===null,
        sessionReview:typeof window.runReview?.open==='function'&&typeof window.runReview?.clear==='function'&&
          !!document.getElementById('reviewSource')&&!!document.querySelector('#RunReview[hidden]'),
        releaseAssets:!!document.getElementById('openReview')===${pkg.localOnly}&&
          !!document.getElementById('reviewCheckpoint')===${pkg.localOnly},
        host:typeof workspaceHost?.mount==='function'&&typeof draft?.history==='function'
      }))()`)
      result.packaged = app.isPackaged
      result.hidden = !w.isVisible()
      result.disposable = app.getPath('userData').startsWith(directory + '/')
      result.profileLocation =
        app.getPath('userData') === path.join(directory, pkg.localOnly ? 'Mew Local' : '', 'dev.nuanced.mew')
      result.profileGuard =
        fs.readFileSync(path.join(app.getPath('userData'), 'renderer-generation'), 'utf8') ===
        String(pkg.rendererGeneration)
      const styleToken = () =>
        w.webContents.executeJavaScript(`(() => {
        const value = document.querySelector('meta[name="editor-nonce"]').content
        const policy = document.querySelector('meta[http-equiv="Content-Security-Policy"]').content
        return /^[A-Za-z0-9+/]{32}$/.test(value) && policy.includes("'nonce-" + value + "'") ? value : null
      })()`)
      const first = await styleToken()
      await w.loadURL(require('./runtime.cjs').start)
      const second = await styleToken()
      result.freshDocumentNonce = !!first && !!second && first !== second
      result.noErrors = violations.length === 0
      if (violations.length) console.error('Renderer violations:', violations.length)
      console.log(JSON.stringify(result))
      app.exit(Object.values(result).every(Boolean) ? 0 : 2)
    })
  })
  setTimeout(() => app.exit(3), 25000)
} else if (pkg.verificationOnly !== false) {
  // Verification builds cannot join the release feed or use an existing profile.
  app.exit(5)
  process.exit(5)
}
try {
  require('./runtime.cjs').init()
  if (pkg.localOnly) {
    // A local build never opens the installed product's session or Codex home.
    const isolated = process.argv.includes('--local-sessions')
    if (isolated) app.setPath('appData', fs.mkdtempSync(path.join(app.getPath('temp'), 'mew-test-')))
    const directory = path.join(app.getPath('appData'), 'Mew Local')
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
    if (
      !fs.lstatSync(directory).isDirectory() ||
      fs.realpathSync(directory) !== fs.realpathSync(app.getPath('appData')) + '/Mew Local'
    )
      throw Error('Expected a separate local candidate profile')
    app.setPath('appData', directory)
    app.setPath('sessionData', directory)
  }
  require('./main.cjs')
} catch (error) {
  if (verify) console.error(error instanceof Error ? error.message : 'Startup failed')
  app.exit(4)
  process.exit(4)
}
