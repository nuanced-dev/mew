// Local candidate only. The test parent supplies disposable credentials over
// a private pipe. No user profile, keychain, personal runs or provider tools.
const { cloud } = require('./cloud.cjs')
const { composer, revoke } = require('./preferences.cjs')

module.exports = function loopback({ port, token }) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || typeof token !== 'string' || !token)
    throw Error('Invalid local session')
  const profile = { token, history: [] }
  const store = { read: () => profile, write: value => Object.assign(profile, value) }
  store.revoke = (project, room) => revoke(store, project, room)
  const invoke = cloud(store, null, (url, options) => {
    const { origin, pathname } = new URL(url)
    if (origin !== 'https://app.nuanced.dev' ||
        !['/api/mew/v1/sessions','/api/canvas/projects','/api/canvas/sharing'].includes(pathname))
      throw Error('Only local sessions are enabled')
    return fetch('http://127.0.0.1:' + port + pathname, options)
  })
  return async (action, args) => {
    if (['state', 'session'].includes(action)) return invoke(action, args)
    if (['preferences','preference','composerDrafts','saveComposerDraft','saveComposerDrafts','sessionCache','saveSessionCache'].includes(action))
      return composer(store, action, args)
    if (action === 'list') return []
    if (action === 'homeState') return {
      selected:'home', projects:[{ id:'home', name:'Home' }], runs:[], today:{ items:[] }
    }
    if (action === 'localState' || action === 'localCheck') return { status:'Offline', models:[] }
    if (action === 'listMarkdown') return []
    throw Error('Only shared sessions are enabled')
  }
}
