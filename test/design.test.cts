const test: typeof import('node:test') = require('node:test')
const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const fs: typeof import('node:fs') = require('node:fs')
const os: typeof import('node:os') = require('node:os')
const path: typeof import('node:path') = require('node:path')
const vm: typeof import('node:vm') = require('node:vm')
const { randomBytes, randomUUID }: typeof import('node:crypto') = require('node:crypto')
const { startHost }: import('./fixtures/document-host.cts').Hosts = require('./fixtures/document-host.cjs')
type Saved = {entry:string[],restore?:string}
type StorageContext = {
  composerStorage(destination:()=>string, update:()=>void): {
    load():Promise<void>, leave():Promise<void>, unsaved():boolean
    retain(request:{project:string,prompt:string,requestId:string}):void
    store:{write(key:string, value:{text:string}):void}
  }
}
const helpers = {} as {
  carryPassage(source:string, passage:object, updated:string):{span:{from:number}}
  reviewUnavailable(file:object, passage:object, id:string, candidate:object):string|undefined
  documentDrafts(file:object, content:()=>string|undefined, save:(entries:object[])=>void):{
    write(target:object,text:string):void, read(target:object):string|undefined
    afterPost(target:object,text:string):object[]
  }
}
vm.runInNewContext(fs.readFileSync(require.resolve('../ui/passages.js'), 'utf8'), helpers)
const { carryPassage, documentDrafts, reviewUnavailable } = helpers

test('a late cloud draft restore is still addressed to the original project', async () => {
  const saved:Saved[] = []
  const controls = { retryDraft:{}, notice:{} }
  const context = {
    crypto:{ randomUUID }, setTimeout,
    $:(id:keyof typeof controls) => controls[id],
    call:async (name:string, args:Saved) => {
      if (name === 'composerDrafts') return []
      assert.equal(name, 'saveComposerDraft')
      saved.push(args)
    }
  }
  vm.runInNewContext(fs.readFileSync(require.resolve('../shared/drafts.js'), 'utf8'), context)
  const original = 'https://github.com/example/first'
  let visible = original
  const drafts = (context as typeof context & StorageContext).composerStorage(() => visible, () => {})
  await drafts.load()
  drafts.store.write('first', { text:'Review this' })
  drafts.store.write('first', { text:'' })
  visible = 'https://github.com/example/second'
  drafts.store.write('second', { text:'Review this' })
  drafts.retain({ project:original, prompt:'Review this', requestId:'unconfirmed' })
  drafts.store.write('first', { text:'Review this' })
  await drafts.leave()
  assert.equal(saved.length,4)
  assert.equal(saved[2].entry[2], visible)
  assert.equal(saved[2].restore, undefined)
  assert.equal(saved[3].entry[2], original)
  assert.equal(saved[3].restore, 'unconfirmed')
})

test('draft retries stay with the original recipient and respect a later focus change', async () => {
  const retry:{hidden:boolean,onclick?:()=>Promise<void>,ariaDisabled?:string} = { hidden:true }, input = {}, notice = {textContent:''}
  const document = { activeElement:input }
  const writes:string[][] = []
  const destination = 'https://github.com/example/first'
  let retryWrite = Promise.withResolvers<void>()
  const context = {
    crypto:{ randomUUID }, document,
    $:(id:'retryDraft'|'notice') => ({retryDraft:retry,notice})[id],
    report:(error:Error) => { notice.textContent = error.message },
    workspaceHost:{ focus:() => { document.activeElement = input } },
    call:async (name:string, args:{entries:string[][]}) => {
      if (name === 'composerDrafts') return []
      if (name === 'saveComposerDraft') throw Error('Storage unavailable')
      assert.equal(name,'saveComposerDrafts')
      writes.push(args.entries[0])
      return retryWrite.promise
    }
  }
  vm.runInNewContext(fs.readFileSync(require.resolve('../shared/drafts.js'),'utf8'),context)
  const drafts = (context as typeof context & StorageContext).composerStorage(() => destination, () => {})
  await drafts.load()
  for (const move of [false,true]) {
    const text = move ? 'Another edit' : 'First draft'
    drafts.store.write('first',{text})
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(retry.hidden,false)
    assert.match(notice.textContent,/not saved/)
    document.activeElement = retry
    const pending = retry.onclick!()
    await retry.onclick!()
    assert.equal(retry.ariaDisabled,'true')
    const other = {}
    if (move) document.activeElement = other
    retryWrite.resolve()
    await pending
    assert.equal(document.activeElement,move ? other : input)
    assert.equal(retry.hidden,true)
    assert.equal(notice.textContent,'')
    assert.equal(drafts.unsaved(),false)
    assert.deepEqual(Array.from(writes.at(-1)!).slice(0,3),['first',text,destination])
    retryWrite = Promise.withResolvers<void>()
  }
  assert.equal(writes.length,2)
})

test('review markers separate crowded rows without moving isolated passages', () => {
  const panels = {} as {markerPositions(tops:number[]):number[]}
  vm.runInNewContext(fs.readFileSync(require.resolve('../shared/panels.js'),'utf8'),panels)
  const layout = (tops:number[]) => Array.from(panels.markerPositions(tops))
  assert.deepEqual(layout([]),[])
  assert.deepEqual(layout([40,95.5,104.5,160]),[40,86,114,160])
  assert.deepEqual(layout([-9,0,9,35,200]),[0,28,56,84,200])
  const dense = layout([100,109,118,139,148,157,300])
  assert(dense.every((top,i) => !i || top - dense[i-1] >= 28))
  assert.equal(dense.at(-1),300)
  assert.equal(dense[0] + dense[5],257)
})

test('review availability and final validation require the original occurrence, replacement and live file', () => {
  const source = '🍎\nReview\nReview'
  const from = source.lastIndexOf('Review')
  const range = { from, to:source.length }
  const passage = { ...range, id:'thread', source, quote:'Review', reply:'Check' }
  const edit = { id:'edit', status:'pending', find:passage.quote, replace:passage.reply }
  const thread = { id:passage.id, detached:false, status:'open', messages:[{edit}] }
  const file = { id:'current', conflict:false, review:{annotations:[thread]} }
  const candidate = { threadId:passage.id, editId:edit.id, range, content:source, replacement:passage.reply }
  const unavailable = (overrides:Partial<typeof candidate> = {}) => reviewUnavailable(file, passage, file.id, { ...candidate, ...overrides })
  assert.equal(unavailable(), undefined)
  assert.ok(unavailable({ range:{from:3, to:9} }))
  assert.ok(unavailable({ content:source + '\nReview' }))
  assert.ok(unavailable({ content:source.replace('Review', 'Remove') }))
  assert.ok(unavailable({ replacement:'Changed' }))
  assert.ok(unavailable({ threadId:'other' }))
  assert.ok(unavailable({ editId:'older' }))
  edit.status = 'rejected'
  assert.ok(unavailable({ editId:undefined }))
  edit.status = 'pending'
  thread.detached = true
  assert.ok(unavailable())
  thread.detached = false
  assert.ok(reviewUnavailable(file, passage, 'previous', candidate))
  file.conflict = true
  assert.ok(unavailable())
  assert.equal(carryPassage('First\r\nSecond', { from:6, to:12, quote:'Second' }, 'A\nFirst\nSecond').span.from, 8)
})

test('unposted text is bound to one passage, thread and pending edit, including on dismissal', () => {
  let content:string|undefined = 'Review\nReview'
  const thread = { id:'thread', status:'open', messages:[{edit:{id:'v1', status:'pending'}}] }
  const file = { key:'file', review:{ noteDrafts:[] as object[], annotations:[thread] } }
  const store = documentDrafts(file, () => content, drafts => { file.review.noteDrafts = drafts })
  const comment = { kind:'comment', fileId:file.key, passage:{from:7, to:13, quote:'Review'} }
  const reply = { kind:'reply', fileId:file.key, threadId:thread.id, editId:'v1' }
  store.write(comment, 'Unsent')
  store.write(reply, 'My reply')
  assert.equal(store.read({ ...comment }), 'Unsent')
  assert.equal(store.read({ ...comment, passage:{from:0, to:6, quote:'Review'} }), undefined)
  assert.equal(store.read({ ...reply, editId:undefined }), undefined)
  assert.equal(store.read({ ...reply, fileId:'other' }), undefined)
  assert.throws(() => store.write({ ...reply, threadId:'other' }, 'No'))
  content = 'Review\nReview\nReview'
  assert.equal(store.read({ ...comment }), undefined)
  assert.equal(store.read(reply), 'My reply')
  assert.equal(store.afterPost(reply, 'Older text').length, 2)
  assert.equal(store.afterPost(reply, 'My reply').length, 1)
  thread.messages[0].edit.id = 'v2'
  assert.equal(store.read(reply), undefined)
  assert.equal(store.read({ ...reply, editId:'v2' }), undefined)
  content = undefined
  assert.throws(() => store.write(comment, 'Old callback'))
  assert.equal(store.read(comment), undefined)
  assert.equal(file.review.noteDrafts.length, 2)
})

test('process restart, refused saves and sign-out never redirect or disclose private review drafts', async t => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-notes-'))
  const key = randomBytes(32)
  const source = 'Review\r\nReview'
  const draft = source.replaceAll('\r\n', '\n')
  const disk = path.join(profile, 'Release.md')
  fs.writeFileSync(disk, source)
  let host: {pid:number,stop():Promise<void>,call(name:string,args?:unknown):Promise<{
    error?:string,value:{id:string,key:string,connected:boolean,review?:unknown}
  }>} | undefined
  const stop = async () => { await host?.stop(); host = undefined }
  t.after(async () => { await stop(); fs.rmSync(profile, { recursive:true, force:true }) })
  const boot = async (seed:boolean) => {
    host = await startHost(profile, key, seed) as NonNullable<typeof host>
    assert.ok((await host!.call('state')).value.connected)
  }
  await boot(true)
  const { id, key:fileId } = (await host!.call('openMarkdown')).value
  const threadId = randomUUID(), editId = randomUUID()
  const review = {
    comments:[], annotations:[{ id:threadId, quote:'Review', status:'open',
      messages:[{text:'Suggestion', edit:{id:editId, status:'pending'}}] }],
    noteDrafts:[
      {kind:'comment', fileId, source:draft, passage:{from:7,to:13,quote:'Review'}, text:'Unposted comment'},
      {kind:'reply', fileId, threadId, editId, text:'Unposted suggestion reply'}
    ]
  }
  const save = (next:object) => host!.call('draftMarkdown', { id, draft, review:next })
  assert.ok(!(await save(review)).error)
  const root = path.join(profile, 'dev.nuanced.mew')
  const record = path.join(root, fs.readdirSync(root).find(name => name.startsWith('writing-'))!)
  assert.equal(fs.statSync(record).mode & 0o777, 0o600)
  const bytes = fs.readFileSync(record)
  assert(!bytes.includes('Unposted'))
  assert(!fs.readFileSync(path.join(root, 'session.bin')).includes('Unposted'))
  for (const note of [{ ...review.noteDrafts[0], fileId:randomUUID() },
      { ...review.noteDrafts[0], source:'Changed' }, { ...review.noteDrafts[1], editId:randomUUID() },
      { ...review.noteDrafts[1], threadId:randomUUID() }])
    assert.ok((await save({ ...review, noteDrafts:[note] })).error)
  await host!.call('failStorage', true)
  assert.ok((await save({ ...review, noteDrafts:[] })).error)
  assert.deepEqual(fs.readFileSync(record), bytes)
  const pid = host!.pid
  await stop()
  await boot(false)
  assert.notEqual(host!.pid, pid)
  const recovered = (await host!.call('openMarkdown')).value
  assert.equal(recovered.key, fileId)
  assert.notEqual(recovered.id, id)
  assert.deepEqual(recovered.review, review)
  assert.ok((await save(review)).error)
  assert.deepEqual((await host!.call('searchMarkdown', {query:'Unposted'})).value, [])
  await host!.call('blockChooser')
  const open = host!.call('openMarkdown')
  assert.equal((await host!.call('logout')).value.connected, false)
  await host!.call('releaseChooser')
  assert.equal((await open).value, undefined)
  assert(!fs.existsSync(record))
  assert.ok((await host!.call('draftMarkdown', { id:recovered.id, draft, review })).error)
  await stop()
  await boot(true)
  assert.ok((await host!.call('recoverMarkdown', {key:fileId})).error)
  assert.equal((await host!.call('openMarkdown')).value.review, undefined)
  assert.equal(fs.readFileSync(disk, 'utf8'), source)
})

test('only the skill catalog accepts a list in place of a Home snapshot', async () => {
  const skill = {name:'review', path:'/project/SKILL.md', description:'Review', cwd:'/project', enabled:true}
  const context = {
    document:{getElementById:()=>({}), querySelector:()=>null, querySelectorAll:()=>[]},
    window:{mew:async () => ({value:[skill]})}, setInterval(){}
  }
  vm.runInNewContext(fs.readFileSync(require.resolve('../ui/app.js'),'utf8'),context)
  const {call} = context as typeof context & {call(action:string):Promise<unknown>}
  assert.deepEqual(await call('homeSkills'),[skill])
  await assert.rejects(call('homeState'), /Invalid Home state/)
  skill.enabled = false
  await assert.rejects(call('homeSkills'), /Invalid skill catalog/)
})

test('pairing clears failed codes and ignores late polls and copies during restart', async () => {
  const controls = new Map<string, HTMLElement>()
  function control(id:string) {
    if (!controls.has(id)) controls.set(id, {
      hidden:true, dataset:{}, classList:{add(){},remove(){}}, focus(){}
    } as unknown as HTMLElement)
    return controls.get(id)!
  }
  const click = (id:string) => control(id).onclick!.call(control(id), {} as PointerEvent)
  let poll: () => Promise<void>
  const late = Promise.withResolvers<object>()
  const copy = Promise.withResolvers<void>()
  const replacement = Promise.withResolvers<object>()
  const pairs = [{code:' '}, {code:'first'}, {code:'second'}, replacement.promise]
  const polls = [{error:true}, late.promise, {value:{connected:true}}]
  const context = {
    document:{getElementById:control, querySelector:()=>null, querySelectorAll:()=>[]},
    window:{mew:async (action:string) => action === 'poll' ? polls.shift() :
      {value:action === 'pair' ? await pairs.shift() : {connected:false}}},
    navigator:{clipboard:{writeText:() => copy.promise}},
    setInterval(){}, clearTimeout(){}, setTimeout(fn:typeof poll){ poll = fn; return 1 }
  }
  vm.runInNewContext(fs.readFileSync(require.resolve('../ui/app.js'),'utf8'), context)
  await click('sign')
  assert.equal(control('pairing').hidden,true)
  assert.match(control('hint').textContent!, /No device code/)
  await click('sign')
  assert.equal(control('deviceCode').textContent,'first')
  assert.equal(control('account').textContent,'Waiting for approval')
  await click('openPairing')
  await poll!()
  assert.equal(control('deviceCode').textContent,'')
  assert.equal(control('pairing').hidden,true)
  await click('sign')
  await click('openPairing')
  const oldPoll = poll!()
  const oldCopy = click('copyCode')
  const restarting = click('sign')
  assert.equal(control('deviceCode').textContent,'')
  late.resolve({value:{connected:true}})
  await oldPoll
  assert.equal(control('connectStep').hidden,true)
  replacement.resolve({code:'third'})
  await restarting
  copy.resolve()
  await oldCopy
  assert.equal(control('hint').textContent,'')
  assert.equal(control('deviceCode').textContent,'third')
  await click('openPairing')
  await poll!()
  assert.equal(control('deviceCode').textContent,'')
  assert.equal(control('pairing').hidden,true)
  assert.equal(control('connectStep').hidden,false)
})
