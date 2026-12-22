const test: typeof import('node:test') = require('node:test')
const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const { EventEmitter }: typeof import('node:events') = require('node:events')
const { createHash }: typeof import('node:crypto') = require('node:crypto')
const { latest, stage }: import('../updater.cts').Updater = require('../updater.cjs')
const { validate, newer, versionParts }: import('../release.cts').Release = require('../release.cjs')

const bytes = Buffer.from('disposable Mew archive')
const data = { version: '0.10.0', platform: 'darwin', arch: 'arm64', file: 'Mew-mac-arm64.zip',
  size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }

test('Mew feed ignores drafts, prereleases and older versions and pins the manifest URL', async () => {
  const transport = async (url: string) => {
    if (url === 'https://api.github.com/repos/nuanced-dev/mew/releases?per_page=100&page=1')
      return Response.json([{ tag_name: 'v1.0.0', draft: true }, { tag_name: 'v2.0.0', prerelease: true },
        { tag_name: 'v0.9.1' }, { tag_name: 'v0.10.0' }, { tag_name: 'v0.9.2' }, { tag_name: 'v3.0.0-rc1' }])
    assert.equal(url, 'https://github.com/nuanced-dev/mew/releases/download/v0.10.0/mew-update.json')
    return Response.json(data)
  }
  assert.deepEqual(await latest('0.9.0', transport), data)
  assert.equal(await latest(data.version, transport), undefined)
  assert.equal(await latest('1.0.0', transport), undefined)
  assert(newer('1.0.0', '0.99.99'))
  for (const value of ['00.1.0', '1.0.0-beta', 'v1.0.1', '0.0.0', '../1.0.0', ''])
    assert.throws(() => versionParts(value))
  for (const invalid of [{ file: 'other.zip' }, { arch: 'x64' }, { platform: 'win32' },
    { sha256: 'bad' }, { size: 0 }, { size: 536870913 }, { version: '0.1.0' }])
    assert.throws(() => validate({ ...data, ...invalid }, data.version))
})

test('only verified bytes reach the native updater over an ephemeral loopback feed', async () => {
  const native = Object.assign(new EventEmitter(), {
    setFeedURL(_options: {url:string}) {}, checkForUpdates(): void {}
  })
  let feed: string | undefined
  native.setFeedURL = ({ url }) => { feed = url }
  native.checkForUpdates = async () => {
    try {
      assert.equal(new URL(feed!).hostname, '127.0.0.1')
      assert.equal((await fetch(new URL('/feed', feed!))).status, 404)
      const { url } = await (await fetch(feed!)).json()
      assert.equal(new URL(url).origin, new URL(feed!).origin)
      assert.deepEqual(Buffer.from(await (await fetch(url)).arrayBuffer()), bytes)
      native.emit('update-downloaded')
    } catch (error) { native.emit('error', error) }
  }
  for (const body of ['short', Buffer.alloc(bytes.length), Buffer.alloc(bytes.length + 1)])
    await assert.rejects(stage(native, data, async () => new Response(body)))
  assert.equal(feed, undefined)
  const transport = async (url: string) => {
    assert.equal(url, 'https://github.com/nuanced-dev/mew/releases/download/v0.10.0/Mew-mac-arm64.zip')
    return new Response(bytes)
  }
  await stage(native, data, transport)
  await assert.rejects(fetch(feed!))
  native.checkForUpdates = () => native.emit('error', Error('signature rejected'))
  await assert.rejects(stage(native, data, transport), /signature rejected/)
  assert.equal(native.listenerCount('update-downloaded'), 0)
})
