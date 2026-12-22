// Use the released readers and the staged production handlers. Only the OS, provider
// and Squirrel boundary are simulated. No test account or external request is used.
const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const fs: typeof import('node:fs') = require('node:fs')
const path: typeof import('node:path') = require('node:path')
const cryptoAPI: typeof import('node:crypto') = require('node:crypto')
const { execFileSync }: typeof import('node:child_process') = require('node:child_process')
const { EventEmitter }: typeof import('node:events') = require('node:events')

const readers = [
  { version: '0.1.2', revision: 'b87289982554d0a6ec46708dd666a2d43bd5427a', extension: 'cjs' },
  { version: '0.1.3', revision: '4dc2cb46540ab7f7d90817b89b037168b26248ca', extension: 'cts' }
]
const bundle = path.resolve(process.argv[2], 'Mew.app')
const app = path.join(bundle, 'Contents/Resources/app')
const load = (name: string): unknown => require(path.join(app, name))
const sha = (input: Buffer) => cryptoAPI.createHash('sha256').update(input).digest('hex')

type Identity = {
  version: string, renderer: string, rendererGeneration: number, componentRevision: string,
  componentVersion: string, revision: string
}
type Manifest = Identity & { file: string, platform: string, arch: string, size: number, sha256: string, runtimeSha256: string }
const pkg = load('package.json') as Identity & {localOnly: boolean, verificationOnly: boolean}

class NativeConsumer extends EventEmitter {
  feed = ''
  served = false
  setFeedURL({url}: {url:string}) { this.feed = url }
  checkForUpdates() {
    this.consume().then(() => this.emit('update-downloaded'), error => this.emit('error', error))
  }
  async consume() {
    assert.match(this.feed, /^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9-]+\/feed$/)
    const {url} = await (await fetch(this.feed)).json() as {url:string}
    assert.equal(url,this.feed.replace(/feed$/,'Mew-mac-arm64.zip'))
    const bytes = Buffer.from(await (await fetch(url)).arrayBuffer())
    assert.equal(sha(bytes), this.expected)
    this.served = true
  }
  expected = ''
}

function previousReader(root: string, { revision: baseline, version, extension }: typeof readers[number]) {
  execFileSync('git',['merge-base','--is-ancestor',baseline,'HEAD'])
  const prior = (file: string): Buffer => execFileSync('git', ['show', baseline + ':' + file])
  const dir = path.join(root, version)
  fs.mkdirSync(dir)
  const old = JSON.parse(prior('package.json').toString()) as {version:string}
  const ui = JSON.parse(prior('tools/ui.lock.json').toString()) as {version:string,revision:string}
  const previous: Identity = {version:old.version,renderer:'shared',rendererGeneration:1,revision:baseline,
                             componentVersion:ui.version,componentRevision:ui.revision}
  assert.equal(previous.version, version)
  const { compile }: import('../tools/compile.cts').Compile = require('../tools/compile.cts')
  for (const name of ['release','channel','updater']) {
    const file = name + '.' + extension
    fs.writeFileSync(path.join(dir,name + '.cjs'),compile(file,prior(file)),{flag:'wx'})
  }
  fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify(previous),{flag:'wx'})
  const reader = require(path.join(dir,'updater.cjs')) as {
    latest(current: string, transport: (url:string)=>Promise<Response>): Promise<Manifest | undefined>
    stage(native:NativeConsumer, update:Manifest, transport:(url:string)=>Promise<Response>): Promise<void>
  }
  const channel = require(path.join(dir,'channel.cjs')) as {
    eligible(current:Identity, data:Manifest, version:string):Manifest
    verifyArchive(file:string, update:Manifest):Promise<void>
  }
  return {reader, channel, old, ui, previous}
}

async function upgrade(dir: string) {
  const file = 'Mew-mac-arm64.zip'
  const zip = path.join(dir,file)
  execFileSync('/usr/bin/ditto', ['-c','-k','--sequesterRsrc','--keepParent',bundle,zip])
  const bytes = fs.readFileSync(zip)
  const {version,renderer,rendererGeneration,componentVersion,componentRevision,revision} = pkg
  const update: Manifest = {version,renderer,rendererGeneration,componentVersion,componentRevision,revision,
    platform:'darwin',arch:'arm64',file,sha256:sha(bytes),size:bytes.length,
    runtimeSha256:sha(fs.readFileSync(path.join(app,'runtime-files.json')))}
  for (const baseline of readers) await checkReader(previousReader(dir, baseline), update, bytes)
}

async function checkReader({reader, channel, old, ui, previous}: ReturnType<typeof previousReader>,
    update: Manifest, bytes: Buffer<ArrayBuffer>) {
  const { version, file } = update
  const transport = async (url:string) => {
    const base = 'https://github.com/nuanced-dev/mew/releases/download/v'+version+'/'
    if (url === 'https://api.github.com/repos/nuanced-dev/mew/releases?per_page=100&page=1')
      return Response.json([{tag_name:'v'+version}])
    if (url === base+'mew-update.json') return Response.json(update)
    assert.equal(url,base+file)
    return new Response(bytes)
  }
  assert.deepEqual(await reader.latest(old.version,transport),update)
  assert.equal(await reader.latest(version,transport),undefined)
  for (const variant of [{renderer:'standalone'}, {version:old.version}, {rendererGeneration:0},
                         {componentVersion:'0.0.1'}, {componentVersion:ui.version,componentRevision:'0'.repeat(40)}]) {
    const invalid = {...update, ...variant}
    assert.throws(() => channel.eligible(previous,invalid,invalid.version))
  }
  const receiver = new NativeConsumer()
  receiver.expected = update.sha256
  await assert.rejects(reader.stage(receiver,{...update,sha256:'0'.repeat(64)},transport),/Archive mismatch/)
  await assert.rejects(reader.stage(receiver,{...update,runtimeSha256:'0'.repeat(64)},transport),/inventory mismatch/)
  assert.equal(receiver.feed, '')
  await reader.stage(receiver,update,transport)
  assert(receiver.served)
  await assert.rejects(fetch(receiver.feed))
}

async function run() {
  assert.equal(pkg.renderer,'shared')
  assert.equal(pkg.localOnly,false)
  assert.equal(pkg.verificationOnly,false)
  assert.equal(pkg.revision,process.env.MEW_REVISION)
  if (process.argv[3] === '--signed-archive' || process.argv[3] === '--published') {
    const channel = require('../channel.cts') as {verifyArchive(file:string, update:Manifest):Promise<void>}
    const release = require('../release.cts') as {validate(data:unknown, version:string): Manifest}
    const update = release.validate(JSON.parse(fs.readFileSync('out/delivery/mew-update.json','utf8')),pkg.version)
    const file = path.resolve('out/delivery',update.file)
    assert.equal(update.revision,pkg.revision)
    assert.equal(update.size,fs.statSync(file).size)
    assert.equal(update.sha256,sha(fs.readFileSync(file)))
    await channel.verifyArchive(file,update)
    const dir = fs.mkdtempSync(path.resolve('out/feed-check-'))
    try {
      for (const baseline of readers) {
        const prior = previousReader(dir, baseline)
        prior.channel.eligible(prior.previous,update,pkg.version)
        await prior.channel.verifyArchive(file,update)
        if (process.argv[3] === '--published') {
          assert.deepEqual(await prior.reader.latest(prior.old.version,fetch),update)
          assert.equal(await prior.reader.latest(pkg.version,fetch),undefined)
        }
      }
    } finally { fs.rmSync(dir,{recursive:true,force:true}) }
    return
  }
  const dir = fs.mkdtempSync(path.resolve('out/release-check-'))
  try {
    const { continuity }: import('./fixtures/continuity.cts').Continuity = require('./fixtures/continuity.cts')
    await continuity(dir, app, pkg.rendererGeneration)
    await upgrade(dir)
    fs.writeFileSync('out/upgrade.json',JSON.stringify({
      revision:pkg.revision,previousVersions:readers.map(reader => reader.version),
      personalCloud:true,interruptedSend:true,draftRecovery:true,
      previousUpdater:true,rollbackBlocked:true,nativeUpgrade:false,liveService:false
    }, null, 2)+'\n',{flag:'wx'})
    console.log('Packaged recovery, simulated Cloud and previous updater passed')
  } finally { fs.rmSync(dir, {recursive:true,force:true}) }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
