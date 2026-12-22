// Use the released readers and the staged production handlers. Only the OS, provider
// and Squirrel boundary are simulated. No test account or external request is used.
const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const fs: typeof import('node:fs') = require('node:fs')
const path: typeof import('node:path') = require('node:path')
const cryptoAPI: typeof import('node:crypto') = require('node:crypto')
const { execFileSync }: typeof import('node:child_process') = require('node:child_process')
const { EventEmitter }: typeof import('node:events') = require('node:events')

const baseline = 'b87289982554d0a6ec46708dd666a2d43bd5427a'
const bundle = path.resolve(process.argv[2], 'Mew.app')
const app = path.join(bundle, 'Contents/Resources/app')
const load = (name: string): unknown => require(path.join(app, name))
const sha = (input: Buffer) => cryptoAPI.createHash('sha256').update(input).digest('hex')
const uuid = cryptoAPI.randomUUID
const repository = 'https://github.com/example/recovery'
const prior = (file: string): Buffer => execFileSync('git', ['show', baseline + ':' + file])

type Identity = {
  version: string, renderer: string, rendererGeneration: number, componentRevision: string,
  componentVersion: string, revision: string
}
type Manifest = Identity & { file: string, platform: string, arch: string, size: number, sha256: string, runtimeSha256: string }
type Session = { token: string, history: unknown[], pending?: { requestId: string } }
type ResponseBody = { error?: boolean, value?: unknown }
type TestHost = { call(action: string, args?: unknown): Promise<ResponseBody>, stop(): Promise<void> }
type Cloud = (store: {read(): Session, write(value: Session): void}, open: () => never,
              send: (url: string, init: {method: string, headers: Record<string,string>, body?: string,
                redirect: string}) => Promise<Response>) => (action: string, args?: unknown) => Promise<unknown>
const pkg = load('package.json') as Identity & {localOnly: boolean, verificationOnly: boolean}

async function recover(profile: string) {
  const { startHost } = require('./fixtures/document-host.cjs') as {
    startHost(profile: string, key: Buffer, seed: unknown, app: string): Promise<TestHost>
  }
  const key = cryptoAPI.randomBytes(32)
  const pending = {requestId:uuid(), project:repository, prompt:'Previous request'}
  const history = [{id:uuid(), project:repository}]
  const drafts = [['home', 'Unsent Home', null, uuid()], ['cloud', 'Newer text', repository, uuid()]]
  const preferences = {size:'Large', model:'selected-model'}
  const seed = {token:uuid(), history, pending, composerDrafts:drafts, preferences}
  const shared = {key:uuid()+':'+uuid(), writer:uuid()}
  const item = {draft:'Private message', body:{requestId:uuid()}}
  const dir = path.join(profile, 'dev.nuanced.mew')
  const session = path.join(dir, 'session.bin')
  const floor = path.join(dir, 'renderer-generation')
  const first = await startHost(profile, key, seed, app)
  try {
    const before = fs.readFileSync(session)
    await first.call('failStorage', true)
    assert.equal((await first.call('state')).error, true)
    assert.deepEqual(fs.readFileSync(session), before)
    assert(!fs.existsSync(floor))
    await first.call('failStorage', false)
    assert.deepEqual((await first.call('state')).value, {connected:true, pending, history})
    assert.equal(fs.readFileSync(floor,'utf8'), String(pkg.rendererGeneration))
    assert.deepEqual((await first.call('composerDrafts')).value, drafts)
    assert.deepEqual((await first.call('preferences')).value, preferences)
    await first.call('sessionCache', shared)
    assert.equal((await first.call('saveSessionCache', {...shared,value:item})).value, true)
    assert(!fs.readFileSync(session).includes(item.draft))
  } finally {
    await first.stop()
  }
  const stored = fs.readFileSync(session)
  const locked = await startHost(profile, cryptoAPI.randomBytes(32), false, app)
  try {
    assert.equal((await locked.call('state')).error, true)
    assert.deepEqual(fs.readFileSync(session), stored)
  } finally { await locked.stop() }
  const reopened = await startHost(profile, key, false, app)
  try {
    assert.deepEqual((await reopened.call('state')).value, {connected:true, pending, history})
    assert.deepEqual((await reopened.call('composerDrafts')).value, drafts)
    assert.deepEqual((await reopened.call('sessionCache', {...shared,writer:uuid()})).value, item)
    assert.equal((await reopened.call('saveSessionCache', {...shared,value:null})).error, true)
    assert.deepEqual((await reopened.call('sessionCache', {key:shared.key})).value, item)
  } finally { await reopened.stop() }
}

async function personalCloud() {
  const {cloud} = load('cloud.cjs') as {cloud:Cloud}
  const token = uuid()
  let session: Session = {token, history:[]}
  const store = {read:()=>structuredClone(session), write:(s:Session)=>{ session=structuredClone(s) }}
  const bodies: string[] = []
  const calls: string[] = []
  const fresh = () => cloud(store, () => assert.fail('Unexpected browser'), async (url, init) => {
    assert.equal(init.headers.Authorization, 'Bearer '+token)
    assert.equal(init.redirect, 'error')
    const base = 'https://app.nuanced.dev/api/mew/v1'
    assert(url.startsWith(base+'/'))
    const route = init.method+' '+url.slice(base.length)
    calls.push(route)
    switch (route) {
      case 'POST /sessions': return new Response('missing', {status:404})
      case 'POST /runs':
        assert(init.body)
        bodies.push(init.body)
        if (bodies.length === 1) return new Response(null, {status:503})
        return Response.json({id:'run-1'})
      case 'GET /runs': return Response.json({runs:[{id:'run-1'}]})
      case 'GET /runs/run-1': return Response.json({status:'running'})
      case 'POST /runs/run-1/cancel': return Response.json({})
      default: throw Error('Unexpected cloud route')
    }
  })
  const api = fresh()
  await assert.rejects(api('session',{body:{op:'projects'}}), {status:404,unsupported:true})
  const request = {project:repository,prompt:'My private request'}
  await assert.rejects(api('start', request), {status:503})
  const pending = session.pending
  assert(pending?.requestId)
  const again = fresh()
  await assert.rejects(again('start',{...request,prompt:'Other text'}))
  assert.equal(bodies.length, 1)
  const result = await again('start', request)
  assert.deepEqual(result, {id:'run-1'})
  assert.deepEqual(bodies, [JSON.stringify(pending), JSON.stringify(pending)])
  assert.equal(session.pending, undefined)
  assert.deepEqual(await again('list'), [result])
  assert.deepEqual(await again('get', result), {status:'running'})
  await again('cancel', result)
  assert.deepEqual(calls,['POST /sessions','POST /runs','POST /runs','GET /runs',
                          'GET /runs/run-1','POST /runs/run-1/cancel'])
}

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

async function upgrade(dir: string) {
  execFileSync('git',['merge-base','--is-ancestor',baseline,'HEAD'])
  const old = JSON.parse(prior('package.json').toString()) as {version:string}
  const ui = JSON.parse(prior('tools/ui.lock.json').toString()) as {version:string,revision:string}
  const previous: Identity = {version:old.version,renderer:'shared',rendererGeneration:1,revision:baseline,
                             componentVersion:ui.version,componentRevision:ui.revision}
  assert.equal(previous.version, '0.1.2')
  for (const file of ['release.cjs','channel.cjs','updater.cjs'])
    fs.writeFileSync(path.join(dir,file),prior(file),{flag:'wx'})
  fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify(previous),{flag:'wx'})
  const reader = require(path.join(dir,'updater.cjs')) as {
    latest(current: string, transport: (url:string)=>Promise<Response>): Promise<Manifest | undefined>
    stage(native:NativeConsumer, update:Manifest, transport:(url:string)=>Promise<Response>): Promise<void>
  }
  const channel = require(path.join(dir,'channel.cjs')) as {
    eligible(current:Identity, data:Manifest, version:string):Manifest
  }
  const file = 'Mew-mac-arm64.zip'
  const zip = path.join(dir,file)
  execFileSync('/usr/bin/ditto', ['-c','-k','--sequesterRsrc','--keepParent',bundle,zip])
  const bytes = fs.readFileSync(zip)
  const {version,renderer,rendererGeneration,componentVersion,componentRevision,revision} = pkg
  const update: Manifest = {version,renderer,rendererGeneration,componentVersion,componentRevision,revision,
    platform:'darwin',arch:'arm64',file,sha256:sha(bytes),size:bytes.length,
    runtimeSha256:sha(fs.readFileSync(path.join(app,'runtime-files.json')))}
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
  if (process.argv[3] === '--signed-archive') {
    const channel = require('../channel.cjs') as {verifyArchive(file:string, update:Manifest):Promise<void>}
    const release = require('../release.cjs') as {validate(data:unknown, version:string): Manifest}
    const update = release.validate(JSON.parse(fs.readFileSync('out/delivery/mew-update.json','utf8')),pkg.version)
    const file = path.resolve('out/delivery',update.file)
    assert.equal(update.revision,pkg.revision)
    assert.equal(update.size,fs.statSync(file).size)
    assert.equal(update.sha256,sha(fs.readFileSync(file)))
    await channel.verifyArchive(file,update)
    return
  }
  const dir = fs.mkdtempSync(path.resolve('out/release-check-'))
  try {
    await recover(dir)
    await personalCloud()
    await upgrade(dir)
    fs.writeFileSync('out/upgrade.json',JSON.stringify({
      revision:pkg.revision,previousVersion:'0.1.2',personalCloud:true,interruptedSend:true,draftRecovery:true,
      previousUpdater:true,rollbackBlocked:true,nativeUpgrade:false,liveService:false
    }, null, 2)+'\n',{flag:'wx'})
    console.log('Packaged recovery, simulated Cloud and previous updater passed')
  } finally { fs.rmSync(dir, {recursive:true,force:true}) }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
