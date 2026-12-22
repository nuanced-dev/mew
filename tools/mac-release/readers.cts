// Exercise the public legacy updater and the actual signed app's reader. These
// metadata checks complement the older shared readers and the native Mac test.
const fs: typeof import('node:fs') = require('node:fs')
const { join, resolve }: typeof import('node:path') = require('node:path')
const { execFileSync }: typeof import('node:child_process') = require('node:child_process')
const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const revision = 'b657d2c9757561ef6099ca1b500e3163c7437433'
const git = (...args: string[]) => execFileSync('git', args, { encoding:'utf8' })
type Reader = { latest(current:string, transport?:typeof fetch): Promise<unknown> }
const app = resolve('out/Mew-darwin-arm64/Mew.app/Contents/Resources/app')
const update = JSON.parse(fs.readFileSync('out/delivery/mew-update.json','utf8')) as import('../../release.cts').Update
const current: Reader = require(join(app,'updater.cjs'))
const channel: import('../../channel.cts').Channel = require(join(app,'channel.cjs'))
const identity = require(join(app,'package.json'))
async function verify() {
  assert.equal(identity.revision, process.env.MEW_REVISION)
  assert.equal(update.revision, identity.revision)
  assert.equal(update.version, identity.version)
  for (const invalid of [update, {...update, version:'0.1.1'}, {...update, version:'99.0.0', renderer:'standalone'},
    {...update, version:'99.0.0', rendererGeneration:0}]) {
    assert.throws(() => channel.eligible(identity, invalid, invalid.version))
  }
  git('merge-base','--is-ancestor',revision,identity.revision)
  assert.match(git('show',revision + ':.github/workflows/mac.yml'),/MEW_RELEASE_VERSION: 0\.1\.1\b/)
  const folder = fs.mkdtempSync(resolve('out/legacy-reader-'))
  try {
    for (const file of ['updater.cjs','release.cjs'])
      fs.writeFileSync(join(folder,file),git('show',revision + ':' + file),{flag:'wx'})
    const legacy: Reader = require(join(folder,'updater.cjs'))
    if (process.argv[2] === '--published') {
      assert(!process.env.GH_TOKEN && !process.env.GITHUB_TOKEN)
      assert.deepEqual(await legacy.latest('0.1.1'), update)
      assert.equal(await current.latest(identity.version), undefined)
      console.log('Anonymous legacy discovery and current no-reoffer checks passed')
    } else {
      const listing: typeof fetch = async url => {
        if (url === 'https://api.github.com/repos/nuanced-dev/mew/releases?per_page=100&page=1')
          return Response.json([{tag_name:'v' + update.version}])
        assert.equal(url, 'https://github.com/nuanced-dev/mew/releases/download/v' + update.version + '/mew-update.json')
        return Response.json(update)
      }
      assert.deepEqual(await legacy.latest('0.1.1',listing),update)
      assert.equal(await current.latest(identity.version,listing), undefined)
      console.log('Legacy reader, rollback and current no-reoffer checks passed on a local listing')
    }
  } finally {
    fs.rmSync(folder, {recursive:true,force:true})
  }
}
verify().catch(() => { console.error('Release reader verification failed'); process.exitCode = 1 })
