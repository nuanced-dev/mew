// Run after building both verification artifacts. Only loopback and synthetic users.
const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const fs: typeof import('node:fs') = require('node:fs')
const http: typeof import('node:http') = require('node:http')
const { chromium, webkit }: typeof import('playwright') = require('playwright')
const { randomUUID }: typeof import('node:crypto') = require('node:crypto')
const mac = process.argv[2] + '/Mew.app/Contents/Resources/app'
const ios = process.env.MOBILE_RESOURCES || 'out/ios/Build/Products/Debug-iphonesimulator/Mew.app'
const { cloud } = require(require('node:path').resolve(mac,'cloud.cjs'))
const read = (file:string|number) => fs.readFileSync(file, 'utf8')
const projectId = randomUUID(), sessionId = randomUUID(), invitationId = randomUUID()
const users = ['Sam','Lee'].map((login,i) => ({ login, userId:randomUUID(), role:i ? 'member':'owner', online:true }))
import type {Browser, BrowserContext, BrowserType, Page} from 'playwright'
type RequestBody = {[key:string]:unknown,op:string,text?:string,projectId?:string,requestId?:string,checkpointId?:string}
type Row = {kind:string,text?:string,command?:string,pin?:string,runId?:string,checkpointId?:string}
type Cache = {draft?:string,body?:RequestBody,sharedProject?:string}
declare global {
  interface Window {
    requests:string[]
    closes:number
    restore(value:string|{status:number}):void
    decline():void
    sessionCall(data:{restore?:boolean,close?:boolean,body?:RequestBody}):Promise<boolean|{value?:unknown,status?:number}|string>
    privateStorage(action:string,args?:object):Promise<Cache>
    storageOffline?:boolean
    previewed:boolean
    resumeShared():void
  }
}
const messages:{text:string,cursor:number,sentAt:string}[] = []
const events:{kind:string,actor?:string,run:string,seq:number,data:Record<string,unknown>,created:string}[] = []
const requests:RequestBody[] = [], receipts = new Map<string,unknown>()
const pin = 'example/decoder@' + '1'.repeat(40)
const history:{record:Row,revision?:number}[] = [{record:{kind:'goal',text:'Prove decoded deltas reconstruct exact bytes'}}]
const objectives = [1,2].map(() => ({kind:'checkpoint',runId:randomUUID(),checkpointId:randomUUID(),
  pin:'octocat/hello-world@' + '2'.repeat(40),command:'mew-agent',credential:'mew-openai'}))
history.push(...objectives.map(record=>({record})))
const second = randomUUID()
let deniedRead = false, missingRoute = false, legacy = false, nextTitle:string|undefined, saved = ''
let title:string|undefined, invited = false, joined = false, revoked = false, drop = false, offline = false
const mobileCache = new Map()
let expectedTarget:string|undefined = randomUUID(), changeAtDispatch = false
let agentAvailable = true, viewOnly = false, loseAgentRequest = false, loseAgentResponse = false
const service = http.createServer(async (req,res) => {
  const index = req.headers.authorization === 'Bearer sam' ? 0 : 1
  assert.equal(req.headers.authorization, index ? 'Bearer lee' : 'Bearer sam')
  const person = users[index]
  let raw = ''
  for await (const chunk of req) raw += chunk
  const data = JSON.parse(raw || '{}')

  assert.equal(req.method,'POST')
  assert.equal(req.headers['content-type'],'application/json')
  if (missingRoute) return res.writeHead(404).end()
  requests.push(data)
  if (loseAgentRequest && data.op === 'invoke') { loseAgentRequest = false; return res.destroy() }
  const send = (response:unknown, code = 200) => {
    if (data.requestId && code === 200) receipts.set(data.requestId, response)
    if (drop && data.op === 'message') { drop = false; return res.destroy() }
    if (loseAgentResponse && data.op === 'invoke') { loseAgentResponse = false; return res.destroy() }
    res.writeHead(code, {'Content-Type':'application/json'}).end(JSON.stringify(response))
  }
  if (data.op === 'projects' || data.op === 'members') {
    assert.equal(req.url,'/api/mew/v1/sessions')
    return send({},400)
  }
  if (req.url === '/api/canvas/projects') {
    assert.deepEqual(data,{op:'list'})
    return send({projects:[{id:projectId,name:'Decoder',role:person.role}]})
  }
  assert.equal(data.projectId,projectId)
  if (req.url === '/api/canvas/sharing') {
    assert.equal(index,0)
    assert.equal(data.op,'project-status')
    return send({you:person.userId,roster:users.map(u=>({id:u.userId,githubLogin:u.login}))})
  }
  assert.equal(req.url,'/api/mew/v1/sessions')
  if (deniedRead && data.op === 'read') return send({error:'Permission denied.'},403)
  if (index && revoked) return send({error:'Session unavailable.'},404)
  if (offline) return res.destroy()
  if (legacy && ['project','history'].includes(data.op)) return send({},400)
  if (data.op === 'project') {
    assert([sessionId,second].includes(data.sessionId))
    const {task,entry,revision} = data.request
    if (task === 'append') {
      assert.equal(revision,history.length)
      history.push({record:entry,revision:history.length+1})
      return send({revision:history.length})
    }
    if (task === 'resume') {
      assert.equal(data.request.checkpointId,history.at(-1)!.record.checkpointId)
      return send({projectId,revision:history.length,checkpoint:history.at(-1)!.record,repository:{pin,files:['decoder.rtt']}})
    }
    assert.equal(task,'recover')
    return send({projectId,revision:history.length,history:history.map(row =>
      row.record.command === 'mew-agent' ? {...row,expectedTarget} : row)})
  }
  if (data.sessionId === second) {
    if (data.op === 'history') return send({events:[],execute:false})
    if (data.op === 'read') return send({people:[person],messages:[],cursor:0})
    assert.equal(data.op,'presence')
    return send({online:data.online})
  }
  if (data.op === 'checkpoint') {
    const output = events.find(event => event.run === data.run && event.data?.type === 'output')
    if (!output) return send({},400)
    return send({ projectId, run:data.run, revision:pin.split('@')[1], checkpointId:history.at(-1)!.record.checkpointId,
      status:events.some(event => event.run === data.run && event.kind === 'cancelled') ? 'cancelled' : 'running',
      lastConfirmed:2, artifacts:[{session:sessionId,type:'output',seq:output.seq}] })
  }
  if (receipts.has(data.requestId)) return send(receipts.get(data.requestId))
  const base = '/api/mew/v1/sessions'
  assert.equal(req.url,base)
  if (!['history','invoke','steer','cancel'].includes(data.op)) {
    assert.equal(data.projectId,projectId)
    assert.equal(req.method,'POST')
    if (data.op === 'list') return send({ sessions:title && (!index || invited)
      ? [{ sessionId, invitationId, title, accepted:!index || joined, role:person.role },
        ...(nextTitle && !index ? [{sessionId:second,title:nextTitle,role:viewOnly ? 'viewer' : 'owner',accepted:true}] : [])] : [] })
    if (data.op === 'create' && title) { nextTitle=data.title; return send({sessionId:second}) }
    if (data.op === 'create') { title = data.title; return send({sessionId}) }
    assert.equal(data.sessionId,sessionId)
    if (data.op === 'invite') {
      assert.equal(data.userId,users[1].userId)
      invited = true
      return send({ invitationId })
    }
    if (data.op === 'accept') {
      assert.equal(data.invitationId,invitationId)
      joined = true
      return send({accepted:true})
    }
    assert(!index || joined)
    if (data.op === 'presence') return send({online:true})
    if (data.op === 'message') {
      messages.push({ ...person, text:data.text, cursor:messages.length+1, sentAt:new Date().toISOString() })
      return send(messages.at(-1))
    }
    assert.equal(data.op,'read')
    return send({people:joined ? users : [users[0]], messages:messages.slice(data.after), cursor:messages.length, more:false})
  }
  assert.equal(data.sessionId,sessionId)
  if (data.op === 'history') return send({execute:true,credentials:agentAvailable,events:events.slice(data.after)})
  const run = data.run || objectives.find(item=>item.checkpointId===data.checkpointId)?.runId
  assert(run)
  if (data.op === 'invoke' && changeAtDispatch) {
    changeAtDispatch = false
    expectedTarget = randomUUID()
  }
  if (data.op === 'invoke' && (!expectedTarget || data.expectedTarget !== expectedTarget)) return send({},409)
  if (data.op === 'invoke') assert(!events.some(e=>e.run===run))
  function append(kind:string, actor?:string, payload:Record<string,unknown> = {}) {
    events.push({ kind, actor, run, seq:events.length+1, data:payload, created:new Date().toISOString() })
  }
  append(data.op,person.userId,{ text:data.text })
  if (data.op === 'invoke' && !events.some(e => e.kind === 'running')) append('running')
  if (data.op === 'cancel') append('cancelled')
  send({receipt:events.at(-1)})
})
const browsers:Browser[] = [], errors: string[] = []
function mobileDocument() {
  return `<meta name="viewport" content="width=device-width, initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-local'; script-src 'nonce-local'; form-action 'none'">
    <style nonce="local">body{margin:0;font:17px system-ui}${read(ios+'/run-review.css')}${read(ios+'/sessions.css')}</style><body>
    <script nonce="local">window.webkit={messageHandlers:{sessions:{postMessage:window.sessionCall}}};${read(ios+'/sessions.js')}
    ${read(ios+'/run-review.js')}</script></body>`
}

async function checkMobileOpening(context:BrowserContext) {
  for (const action of ['dismiss','reject','denied']) {
    const page = await context.newPage()
    page.setDefaultTimeout(5000)
    page.on('pageerror', error => errors.push(error.message))
    await page.evaluate(() => {
      window.requests = []
      window.closes = 0
      window.sessionCall = async data => {
        if (data.restore) return new Promise((resolve, reject) => {
          window.restore = resolve
          window.decline = () => reject(new Error('No project pointer'))
        })
        if (data.close) return ++window.closes > 1
        window.requests.push(data.body!.op)
        return { value:{ projects:[
          { projectId:'00000000-0000-4000-8000-000000000001', name:'Weather stations', role:'member' },
          { projectId:'00000000-0000-4000-8000-000000000002', name:'Tide charts', role:'owner' }
        ] } }
      }
    })
    await page.setContent(mobileDocument())
    const done = page.getByRole('button',{ name:'Done',exact:true })
    await done.waitFor()
    assert(await done.isEnabled())
    const title = await page.locator('#heading').boundingBox()
    const close = await done.boundingBox()
    assert(close && title && close.height >= 44 && title.x + title.width <= close.x)
    assert(Math.abs(title.y + title.height / 2 - close.y - close.height / 2) < 1)
    assert(await page.locator('#findProjects').isHidden())
    assert(await page.locator('#compose').isHidden())
    if (action === 'dismiss') {
      await capture(page,'opening')
      await done.press('Enter')
      await page.getByText(/Could not close shared sessions/).waitFor()
      await done.click()
      await page.locator('#sessions').waitFor({state:'hidden'})
      await page.evaluate(() => window.restore(''))
      assert(await page.locator('#sessions').isHidden())
      assert.equal(await page.evaluate(() => window.closes),2)
    } else {
      if (action === 'denied') {
        await page.evaluate(() => window.restore({status:401}))
        await page.getByText(/Sign in again/).waitFor()
      } else {
        await page.evaluate(() => window.decline())
        await page.getByText(/Could not restore your last project/).waitFor()
        await capture(page,'restore-error')
      }
      assert(await done.isEnabled())
    }
    assert.deepEqual(await page.evaluate(() => window.requests),[])
    if (action === 'reject') {
      await page.setViewportSize({width:320,height:460})
      await page.evaluate(() => { document.body.style.fontSize = '31px' })
      const refresh = page.getByRole('button',{name:'Refresh projects'})
      const header = await page.locator('#sessions header').boundingBox()
      const control = await done.boundingBox()
      assert(control && header && control.y >= header.y && control.y + control.height <= header.y + header.height + 0.5)
      assert(await page.locator('#heading').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      assert(await refresh.evaluate(el => el.getBoundingClientRect().bottom <= el.parentElement!.getBoundingClientRect().bottom))
      await refresh.focus()
      await capture(page,'restore-large')
      await refresh.press('Enter')
      const project = page.getByRole('button',{name:'Weather stations · member'})
      await project.waitFor()
      assert.deepEqual(await page.evaluate(() => window.requests),['projects'])
      await done.click()
      await page.getByText(/Could not close shared sessions/).waitFor()
      assert(await project.isHidden())
    }
    await page.close()
  }
}

async function client(engine:BrowserType, width:number, height:number, mobile:boolean) {
  const browser = await engine.launch({ headless:true, executablePath:mobile ? process.env.WEBKIT : process.env.CHROME })
  browsers.push(browser)
  const context = await browser.newContext({ viewport:{width,height}, isMobile:mobile, reducedMotion:'reduce' })
  const page = await context.newPage()
  page.setDefaultTimeout(9000)
  page.on('pageerror',e => { errors.push(e.message); console.error(e.message) })
  const { composer, revoke } = require(require('node:path').resolve(mac,'preferences.cjs'))
  let profile = { token:mobile?'lee':'sam', history:[] }
  const store = { read:()=>profile, write:(value:typeof profile)=>{ profile=value }, revoke(project?:string, room?:string):void {
    if (!mobile) return revoke(store,project,room)
    const matches = (key:string) => !project || (room ? key === project + ':' + room : key.startsWith(project + ':'))
    for (const key of mobileCache.keys()) if (matches(key)) mobileCache.delete(key)
    if (matches(saved)) saved = ''
  } }
  const invoke = cloud(store, null, (url:string,options:RequestInit) => {
    assert(url.startsWith('https://app.nuanced.dev/api/'))
    return fetch('http://127.0.0.1:' + (service.address() as import('node:net').AddressInfo).port + new URL(url).pathname + new URL(url).search,options)
  })
  await page.exposeFunction('sessionCall', async (args:{close?:boolean,sessionCache?:string,value?:unknown,restore?:boolean,pin:string}) => {
    if (args.close) return true
    if (args.sessionCache) {
      if (!Object.hasOwn(args,'value')) return {value:mobileCache.get(args.sessionCache) ?? null}
      if (args.value) mobileCache.set(args.sessionCache,args.value)
      else mobileCache.delete(args.sessionCache)
      return {value:true}
    }
    if (args.restore) return saved
    if (Object.hasOwn(args,'pin')) { saved = args.pin; return true }
    try { return {value:await invoke('session',args)} }
    catch(error) { const e = error as {status?:number,unsupported?:boolean}; return {status:e.status || 0, unsupported:e.unsupported} }
  })
  if (mobile) {
    await page.setContent(mobileDocument())
  } else {
    await page.exposeFunction('privateStorage',(action:string,args:unknown)=>composer(store,action,args))
    await page.addInitScript(() => {
      Object.assign(window,{mew:async (action:string,args:Record<string,unknown>) => {
        if (window.storageOffline && action === 'saveSessionCache') return {error:true}
        if (['saveSessionCache','sessionCache','preference','preferences','composerDrafts','saveComposerDraft','saveComposerDrafts'].includes(action))
          return {value:await window.privateStorage(action,args)}
        if (action === 'session') return window.sessionCall(args)
        const values:Record<string,unknown> = {
          openMarkdown:{name:'Scope.md',id:'scope',key:'scope',original:'# Delta reconstruction\n\nCompare exact bytes and length for decoded COPY and INSERT.'},
          state:{connected:true,history:[]}, list:[],
          localCheck:{accountLabel:'Example',models:[]},
          homeState:{selected:'home', projects:[{id:'home',name:'Home'},{id:'tools',name:'Tools',path:'/example/tools'}],
            today:{items:[],date:'2026-12-21'}, runs:[{project:'tools',id:'task',active:true,prompt:'Check the parser',status:'running',at:Date.now()}]}
        }
        return {value:values[action] || {}}
      }})
    })
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.host !== 'localhost') return route.abort()
      const file = mac + '/ui' + url.pathname
      return url.pathname === '/index.html'
        ? route.fulfill({contentType:'text/html',body:read(file).replaceAll('__EDITOR_NONCE__','a'.repeat(32))})
        : route.fulfill({path:file})
    })
    await page.goto('http://localhost/index.html')
    await page.getByText('Active work · 1',{exact:true}).waitFor()
    await page.locator('#homeView .composer-textarea').fill('Personal note')
    await capture(page,'home')
    await page.getByRole('button',{name:'Projects',exact:true}).first().click()
    await page.click('#openSessions')
  }
  if (mobile && saved) return page
  await page.locator('#projectName').getByText('Decoder').waitFor()
  return page
}
async function capture(page:Page,name:string) {
  assert(await page.evaluate(()=> Array.from(document.querySelectorAll('#sessions[open],#sessions .compose,#sessions .scroll'))
    .every(n=>n.scrollWidth<=n.clientWidth+1)))
  const inset = await page.evaluate(() => {
    const box = document.querySelector('#docsComposer .composer-shell')?.getBoundingClientRect()
    const rail = document.getElementById('compose')!.getBoundingClientRect()
    if (box?.width) return [box.left - rail.left,rail.right - box.right]
  })
  if (inset) {
    console.log(name, 'composer insets', inset)
    assert(Math.abs(inset[0]-inset[1]) <= 1)
  }
  await page.screenshot({path:(process.env.CAPTURES || 'evidence')+'/'+name+'.png'})
}
async function message(page:Page,text:string,mode='message') {
  if (await page.locator('#docsComposer textarea').count()) {
    await page.getByRole('button',{name:mode==='message'?'People':'Ask agent',exact:true}).click()
    await page.fill('#docsComposer textarea',text)
    await page.locator('#docsComposer textarea').press('Enter')
  } else {
    await page.locator('#docsComposer').getByRole('button',{name:mode==='message'?'People':mode==='steer'?'Steer agent':/Ask agent|Queue agent/}).click()
    await page.fill('#compose textarea',text)
    await page.keyboard.press('Meta+Enter')
  }
  await page.locator('#feed').getByText(text,{exact:false}).first().waitFor()
}
async function run() {
  await new Promise<void>(resolve => service.listen(0,'127.0.0.1',resolve))
  const a = await client(chromium,1080,760,false)
  await a.fill('#titleField','Delta reconstruction')
  await a.click('#create button')
  await a.click('#names')
  await a.getByText('@Lee',{exact:true}).click()
  assert(await a.getByRole('radio',{name:'Member',exact:true}).isChecked())
  await capture(a,'invite')
  await a.click('#invite button[type=submit]')
  await a.click('#names')
  await message(a,'Should the proof cover wire decoding?')
  let b = await client(webkit,390,844,true)
  await checkMobileOpening(b.context())
  await b.getByText('Join · Delta reconstruction',{exact:false}).waitFor()
  await capture(b,'join')
  await b.getByText('Join · Delta reconstruction',{exact:false}).click()
  await b.locator('#feed').getByText(/wire decoding/).waitFor()
  await b.fill('#compose textarea','Private draft')
  assert(!JSON.stringify(requests).match(/Private draft|Personal note/))
  await b.click('#leave')
  await b.context().browser()!.close()
  b = await client(webkit,390,844,true)
  await b.locator('#feed').getByText(/wire decoding/).waitFor()
  assert.equal(await b.inputValue('#compose textarea'),'Private draft')
  await capture(b,'restored-private')
  drop = true
  await b.fill('#compose textarea','Keep the claim to decoded COPY and INSERT.')
  await b.click('#send')
  await b.locator('#retrySession').waitFor()
  const original = mobileCache.get(saved).body
  await b.context().browser()!.close()
  b = await client(webkit,390,844,true)
  await b.locator('#retrySession').waitFor()
  await capture(b,'restored-retry')
  assert.equal(requests.filter(r=>r.requestId===original.requestId).length,1)
  await b.click('#retrySession')
  await b.waitForFunction(()=>!document.querySelector<HTMLTextAreaElement>('#compose textarea')!.value)
  assert.deepEqual(requests.filter(r=>r.requestId===original.requestId),[original,original])
  assert.equal(events.length,0)
  await a.locator('#feed').getByText(/decoded COPY/).waitFor()
  assert.equal(await a.locator('#feed strong').allTextContents().then(x=>x.join()),'Sam,Lee')
  const active = b.locator('#docsComposer [aria-pressed=true]')
  await active.hover()
  assert.equal(await active.evaluate(n=>getComputedStyle(n).backgroundColor),'rgb(255, 255, 255)')
  await capture(b,'phone')
  await b.click('#reviewSource')
  await b.locator('#RunReview').getByText(/Run receipts, Git diff/).waitFor()
  await capture(b,'phone-receipts')
  await b.getByText('Back to session').click()
  await a.click('#projectLine')
  await a.fill('#projectNote','Exclude wire decoding from the claim.')
  await a.click('#record button')
  await a.locator('#projectNotes').getByText(/Exclude wire/).waitFor()
  await a.click('#projectLine')
  await a.getByRole('button',{name:'Ask agent'}).click()
  // Reopening a private draft must preserve its exact checkpoint and caret.
  // Changing a target behind the same checkpoint ID requires a fresh choice.
  const privateDraft = a.locator('#docsComposer textarea')
  const chosen = objectives[1]
  await a.selectOption('#objective', chosen.checkpointId)
  await privateDraft.fill('For the second checkpoint only')
  await privateDraft.evaluate((box:HTMLTextAreaElement) => box.setSelectionRange(8,14,'backward'))
  await a.click('#back')
  await a.getByText(/Delta reconstruction · owner/).click()
  await a.waitForFunction(() => {
    const field = document.querySelector<HTMLTextAreaElement>('#docsComposer textarea')!
    return field === document.activeElement && field.selectionStart === 8 && field.selectionEnd === 14
  })
  assert.equal(await a.inputValue('#objective'),chosen.checkpointId)
  assert.equal(await a.inputValue('#mode'),'invoke')
  const authorized = chosen.runId
  chosen.runId = randomUUID()
  await a.locator('#recipientWarning').getByText(/Choose a recipient/).waitFor()
  assert.equal(await a.inputValue('#mode'),'')
  assert.equal(await a.locator('#docsComposer [aria-pressed=true]').count(),0)
  await privateDraft.press('Enter')
  assert.equal(await privateDraft.inputValue(),'For the second checkpoint only')
  assert(!JSON.stringify(requests).includes('For the second checkpoint only'))
  await capture(a,'changed-checkpoint')
  chosen.runId = authorized
  await a.reload()
  await a.locator('.shared-resume').click()
  await a.locator('#recipientWarning').getByText(/Choose a recipient/).waitFor()
  assert.equal(await privateDraft.inputValue(),'For the second checkpoint only')
  assert.equal(await a.inputValue('#mode'),'')
  assert.equal(await a.locator('#docsComposer [aria-pressed]').count(),3)
  assert.equal(await a.locator('#docsComposer [aria-pressed=true]').count(),0)
  const unaddressed = 'Edited after restoring the private draft'
  await privateDraft.fill(unaddressed)
  await privateDraft.press('Enter')
  assert.equal(await privateDraft.inputValue(),unaddressed)
  assert.equal(await a.inputValue('#mode'),'')
  assert(await a.locator('#send').isDisabled())
  assert(!JSON.stringify(requests).includes(unaddressed))
  await a.getByRole('button',{name:'Ask agent'}).click()
  await a.selectOption('#objective', objectives[0].checkpointId)
  agentAvailable = false
  await a.locator('#status').getByText(/Messages go to people only/).waitFor()
  assert.equal(await a.inputValue('#mode'),'')
  assert(await a.getByRole('button',{name:'Ask agent'}).isDisabled())
  await privateDraft.press('Enter')
  assert.equal(await privateDraft.inputValue(),unaddressed)
  assert(!JSON.stringify(requests).includes(unaddressed))
  await capture(a,'credentials-changed')
  agentAvailable = true
  await a.waitForFunction(() => !document.querySelector<HTMLSelectElement>('#mode')!.options[1].disabled)
  assert.equal(await a.inputValue('#mode'),'')
  // The latest project binding can change between ordinary refreshes.
  await a.getByRole('button',{name:'Ask agent'}).click()
  await a.selectOption('#objective',chosen.checkpointId)
  const beforeSend = 'Review the displayed revision only'
  await privateDraft.fill(beforeSend)
  const originalPin = chosen.pin
  chosen.pin = 'octocat/hello-world@' + '3'.repeat(40)
  await privateDraft.press('Enter')
  await a.locator('#recipientWarning').getByText(/Choose a recipient/).waitFor()
  assert.equal(await privateDraft.inputValue(),beforeSend)
  assert.equal(await a.inputValue('#mode'),'')
  assert(!JSON.stringify(requests).includes(beforeSend))
  chosen.pin = originalPin
  await a.reload()
  await a.locator('.shared-resume').click()
  await a.locator('#recipientWarning').getByText(/Choose a recipient/).waitFor()
  await a.getByRole('button',{name:'Ask agent'}).click()
  await privateDraft.fill('Only the displayed destination')
  changeAtDispatch = true
  await privateDraft.press('Enter')
  await a.locator('#recipientWarning').getByText(/Choose a recipient/).waitFor()
  assert.equal(events.length,0)
  assert.equal(await privateDraft.inputValue(),'Only the displayed destination')
  assert.equal(requests.filter(r=>r.text==='Only the displayed destination').length,1)
  await capture(a,'target-race')
  await a.waitForFunction(()=>!document.querySelector<HTMLSelectElement>('#mode')!.options[1].disabled)
  expectedTarget = undefined
  await a.getByText(/This server cannot confirm agent runs/).waitFor()
  assert(await a.getByRole('button',{name:'Ask agent'}).isDisabled())
  assert(await a.getByRole('button',{name:'People',exact:true}).isEnabled())
  await capture(a,'legacy-no-token')
  expectedTarget = randomUUID()
  await a.waitForFunction(()=>!document.querySelector<HTMLSelectElement>('#mode')!.options[1].disabled)
  // A lost request may have no receipt. A retry with the same ID must
  // never address a new run behind the original checkpoint.
  await a.getByRole('button',{name:'Ask agent'}).click()
  await a.selectOption('#objective',chosen.checkpointId)
  const interrupted = 'Only for the chosen run'
  await privateDraft.fill(interrupted)
  loseAgentRequest = true
  await privateDraft.press('Enter')
  await a.locator('#refreshSession').click()
  await a.locator('#retrySession').waitFor()
  const first = requests.find(item => item.text === interrupted)
  assert(first?.requestId && !receipts.has(first.requestId))
  chosen.runId = randomUUID()
  await a.locator('#retrySession').press('Enter')
  await a.locator('#keepSessionDraft').waitFor()
  assert.equal(requests.filter(item => item.text === interrupted).length,1)
  await a.reload()
  await a.locator('.shared-resume').click()
  const keep = a.locator('#keepSessionDraft')
  await keep.waitFor()
  assert(await a.locator('#retrySession').isHidden())
  assert(await a.locator('#retrySession').isDisabled())
  await a.locator('#retrySession').evaluate((n:HTMLElement) => n.click())
  assert.equal(await privateDraft.inputValue(),interrupted)
  assert(await a.locator('#objective').isHidden())
  assert.equal(await a.locator('#docsComposer [aria-pressed=true]').count(),0)
  await a.setViewportSize({width:680,height:560})
  await a.emulateMedia({colorScheme:'dark'})
  await capture(a,'retry-target-changed')
  await a.evaluate(() => { window.storageOffline = true })
  await keep.click()
  await a.locator('#status').getByText(/original request is still pending/).waitFor()
  const sessionKey = projectId + ':' + sessionId
  const cached = () => a.evaluate(key => window.privateStorage('sessionCache',{key}),sessionKey)
  assert.deepEqual((await cached()).body,first)
  await a.evaluate(() => { window.storageOffline = false })
  await keep.press('Enter')
  await a.waitForSelector('#recipientWarning:focus')
  await privateDraft.press('Enter')
  assert.equal((await cached()).body,undefined)
  assert.equal(await privateDraft.inputValue(),interrupted)
  assert.equal(await a.inputValue('#mode'),'')
  assert.equal(requests.filter(item => item.text === interrupted).length,1)
  assert.equal(events.length,0)
  await a.setViewportSize({width:1080,height:760})
  await a.emulateMedia({colorScheme:'light'})
  await capture(a,'retry-draft-kept')
  chosen.runId = authorized
  await a.reload()
  await a.locator('.shared-resume').click()
  await a.locator('#recipientWarning').getByText(/Choose a recipient/).waitFor()
  assert.equal(await privateDraft.inputValue(),interrupted)
  assert.equal(await a.inputValue('#mode'),'')
  await a.getByRole('button',{name:'Ask agent'}).click()
  await a.selectOption('#objective', objectives[0].checkpointId)
  await privateDraft.fill('')
  await a.click('#context summary')
  assert.match(await a.locator('#included').innerText(),/Sam.*wire decoding.*\nLee.*decoded COPY/)
  await capture(a,'recipient')
  // An accepted instruction can lose just its response. The same target
  // can still recover its receipt with the original request ID.
  const instruction = 'Check the overlapping copy example.'
  loseAgentResponse = true
  await privateDraft.fill(instruction)
  await privateDraft.press('Enter')
  await a.locator('#refreshSession').click()
  await a.locator('#retrySession').waitFor()
  assert.equal(events.filter(item => item.kind === 'invoke').length,1)
  await a.reload()
  await a.locator('.shared-resume').click()
  await a.locator('#retrySession').waitFor()
  assert.equal(requests.filter(item => item.text === instruction).length,1)
  await a.locator('#retrySession').press('Enter')
  await a.waitForFunction(() => !document.querySelector<HTMLTextAreaElement>('#docsComposer textarea')?.value)
  const attempts = requests.filter(item => item.text === instruction)
  assert.equal(attempts.length,2)
  assert.deepEqual(attempts[0],attempts[1])
  assert.equal(events.filter(item => item.kind === 'invoke').length,1)
  assert.equal(await a.inputValue('#mode'),'message')
  assert.deepEqual(Object.keys(requests.find(r=>r.op==='invoke')!).sort(),['checkpointId','expectedTarget','op','projectId','requestId','sessionId','text'])
  await b.getByText('Stop',{exact:true}).waitFor()
  await a.keyboard.press('Escape')
  assert.equal(await a.locator('#homeView .composer-textarea').inputValue(),'Personal note')
  await a.reload()
  await a.locator('.shared-resume').waitFor()
  await a.close()
  await b.close()
  history.push({record:{kind:'checkpoint',checkpointId:randomUUID(),runId:events[0].run,pin,command:'check-decoder'}})
  events.push({kind:'worker',run:events[0].run,seq:3,data:{text:'Worker restarted · Restored checkpoint'},created:new Date().toISOString()})
  b = await client(webkit,390,844,true)
  await b.click('#projectLine')
  await b.click('#resumePoint')
  await b.getByText(/No work started/).waitFor()
  assert.equal(events.length,3)
  await capture(b,'takeover')
  await b.click('#projectLine')
  await message(b,'Include empty files.','steer')
  await message(b,'Review the diagnostics next.','invoke')
  await b.setViewportSize({width:820,height:1024})
  await b.click('#names')
  await capture(b,'tablet')
  // Read-only synthetic receipts. No command or checkout is executed.
  for (const data of [
    {type:'command',seq:1,text:'compare decoded lengths'},
    {type:'output',seq:2,text:'Decoded lengths match.',exitCode:0,stdout:'Lengths match.\n',stderr:'',
      stdoutTruncated:false,stderrTruncated:false,stdoutRedacted:false,stderrRedacted:false}
  ]) events.push({kind:'worker',run:events[0].run,seq:events.length+1,data,created:new Date().toISOString()})
  const returned = await client(chromium,1080,760,false)
  await returned.getByText(/Delta reconstruction · owner/).click()
  await returned.getByText('Cancel queued').waitFor()
  await capture(returned,'mac')
  await returned.locator('#reviewSource').press('Enter')
  await returned.waitForSelector('#close:focus')
  await returned.locator('#RunReview').getByText(/Read only/).waitFor()
  assert(!/undefined/.test(await returned.innerText('#RunReview')))
  await returned.locator('#RunReview article details summary').first().click()
  await returned.locator('#RunReview [data-stream=stdout]').getByText(/Lengths match/).waitFor()
  await capture(returned,'mac-review')
  await returned.keyboard.press('Escape')
  await returned.waitForSelector('#reviewSource:focus')
  assert(await returned.locator('#RunReview').isHidden())
  await returned.emulateMedia({colorScheme:'dark'})
  await returned.setViewportSize({width:680,height:560})
  await returned.locator('#names').press('Enter')
  await capture(returned,'mac-narrow-members')
  await returned.locator('#names').press('Enter')
  await returned.setViewportSize({width:1080,height:760})
  await returned.emulateMedia({colorScheme:'light'})
  await returned.getByRole('button',{name:'Steer agent'}).click()
  await returned.fill('#docsComposer textarea','Only for the current run')
  await returned.getByText('Stop',{exact:true}).click()
  await returned.locator('#feed').getByText(/cancelled/).waitFor()
  await returned.locator('#recipientWarning').getByText(/Choose a recipient/).waitFor()
  await returned.locator('#docsComposer textarea').press('Enter')
  assert.equal(await returned.inputValue('#mode'),'')
  assert.equal(await returned.inputValue('#docsComposer textarea'),'Only for the current run')
  assert(!JSON.stringify(requests).includes('Only for the current run'))
  await returned.getByRole('button',{name:'People',exact:true}).click()
  assert.deepEqual(events.map(e=>e.kind),['invoke','running','worker','steer','invoke','worker','worker','cancel','cancelled'])
  assert.equal(events[0].run,events[3].run)
  assert.equal(events[0].run,events[7].run)
  drop = true
  await returned.fill('#docsComposer textarea','Confirm once')
  await returned.locator('#docsComposer textarea').press('Enter')
  await returned.locator('#retrySession').waitFor()
  await capture(returned,'uncertain')
  assert.equal(requests.filter(x=>x.text==='Confirm once').length,1)
  await returned.reload()
  await returned.locator('.shared-resume').click()
  await returned.locator('#retrySession').waitFor()
  await returned.locator('#feed').getByText(/Confirm once/).waitFor()
  assert.equal(requests.filter(x=>x.text==='Confirm once').length,1)
  assert.equal(await returned.inputValue('#docsComposer textarea'),'Confirm once')
  await returned.click('#retrySession')
  await returned.locator('#feed').getByText(/Confirm once/).waitFor()
  assert.equal(messages.length,3)
  offline = true
  await b.locator('#status').getByText(/interrupted/).waitFor()
  offline = false
  await capture(b,'offline')
  await b.click('#refreshSession')
  await b.locator('#feed').getByText(/Confirm once/).waitFor()
  await b.setViewportSize({width:320,height:460})
  await b.click('#names')
  await b.fill('#compose textarea','A longer message that wraps around the keyboard without hiding the controls.')
  await capture(b,'narrow')
  await b.setViewportSize({width:430,height:900})
  await b.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
  await b.evaluate(() => { document.body.style.fontSize = '23px' })
  await b.waitForFunction(() => {
    const field = document.querySelector<HTMLTextAreaElement>('#compose textarea')!
    return field.clientHeight >= field.scrollHeight && !field.scrollTop
  })
  await capture(b,'large-dark')
  assert(!JSON.stringify(requests).match(/Private draft|Personal note|longer message/))
  await returned.click('#back')
  await returned.fill('#titleField','Follow-up')
  await returned.click('#create button')
  await returned.click('#projectLine')
  await returned.locator('#projectNotes').getByText(/Exclude wire/).waitFor()
  assert.match(await returned.locator('#projectNotes').innerText(),/check-decoder/)
  assert.equal(await returned.locator('#feed').textContent(),'')
  await capture(returned,'new-conversation')
  revoked = true
  await b.getByText(/Access unavailable/).waitFor()
  assert.equal(await b.locator('#feed').textContent(),'')
  assert.equal(await b.locator('#compose textarea').inputValue(),'')
  assert.equal(mobileCache.size,0)
  await capture(b,'revoked')
  await returned.keyboard.press('Escape')
  assert.equal(await returned.locator('#homeView .composer-textarea').inputValue(),'Personal note')
  assert.equal(saved,'')
  await returned.reload()
  await returned.locator('.shared-resume').waitFor()
  await capture(returned,'resume-home')
  await returned.getByRole('button',{name:'Open document',exact:true}).click()
  await returned.click('#openFile')
  await returned.locator('.cm-content').first().waitFor()
  assert.match(await returned.locator('#fileEditor').innerText(),/Compare exact bytes/)
  await capture(returned,'docs')
  await returned.locator('.shared-resume').click()
  await returned.locator('#heading').getByText('Follow-up').waitFor()
  await returned.locator('#projectLine').waitFor()
  await returned.locator('#docsComposer textarea').press('Escape')
  await returned.locator('#sessions').waitFor({state:'hidden'})
  legacy = true
  await returned.locator('.shared-resume').click()
  await returned.locator('#status').getByText(/Messages go to people only/).waitFor()
  assert(await returned.getByRole('button',{name:'Ask agent'}).isDisabled())
  assert(await returned.locator('#projectPane').isHidden())
  await capture(returned,'legacy')
  await returned.click('#reviewSource')
  await returned.locator('#RunReview').getByText('Project goal unavailable').waitFor()
  assert(!(await returned.innerText('#RunReview')).includes('Lengths match'))
  await capture(returned,'legacy-review')
  await returned.click('#leave')
  assert(await returned.locator('#RunReview').isHidden())
  await returned.waitForSelector('#homeView .composer-textarea:focus')
  await returned.locator('.shared-resume').click()
  await returned.locator('#status').getByText(/Messages go to people only/).waitFor()
  const key = projectId + ':' + second
  const pointer = () => returned.evaluate(async () => (await window.privateStorage('preferences')).sharedProject)
  const draft = () => returned.evaluate(key => window.privateStorage('sessionCache',{key}),key)
  await returned.evaluate(async key => {
    const writer = crypto.randomUUID()
    await window.privateStorage('sessionCache',{key,writer})
    return window.privateStorage('saveSessionCache', {
      key, writer, value:{draft:'Before the role change', recipient:{mode:'message'}}
    })
  },key)
  viewOnly = true
  await returned.reload()
  await returned.locator('.shared-resume').click()
  await returned.locator('#status').getByText('View only').waitFor()
  assert(await returned.locator('#compose').isHidden())
  assert.equal(await draft(),null)
  assert(!JSON.stringify(requests).includes('Before the role change'))
  await capture(returned,'view-only')
  await returned.click('#leave')
  viewOnly = false
  await returned.evaluate(async key => {
    const writer = crypto.randomUUID()
    await window.privateStorage('sessionCache',{key,writer})
    return window.privateStorage('saveSessionCache', {
      key, writer, value:{draft:'An older draft without an address'}
    })
  },key)
  await returned.reload()
  await returned.locator('.shared-resume').click()
  await returned.locator('#recipientWarning').getByText(/Choose a recipient/).waitFor()
  await returned.locator('#docsComposer textarea').press('Enter')
  assert.equal(await returned.inputValue('#mode'),'')
  assert.equal(await returned.inputValue('#docsComposer textarea'),'An older draft without an address')
  assert(!JSON.stringify(requests).includes('An older draft without an address'))
  await returned.getByRole('button',{name:'People',exact:true}).click()
  await returned.fill('#docsComposer textarea','Private unsent')
  assert.equal(await pointer(),key)
  missingRoute = true
  await returned.locator('#lobbyStatus').getByText(/unavailable on this server/).waitFor()
  assert(await returned.locator('#feed').isHidden())
  assert(await returned.locator('#findProjects').isHidden())
  assert.equal(await returned.locator('#projectName').textContent(),'')
  assert.equal(await pointer(),key)
  assert.equal((await draft()).draft,'Private unsent')
  await capture(returned,'unsupported')
  await returned.click('#leave')
  missingRoute = false
  deniedRead = true
  await returned.evaluate(() => {
    window.previewed = false
    const check = () => {
      if (document.querySelector<HTMLTextAreaElement>('#docsComposer textarea')?.value) window.previewed = true
    }
    new MutationObserver(check).observe(document.querySelector('#compose')!,{subtree:true,childList:true,characterData:true,attributes:true})
    window.resumeShared()
  })
  await returned.locator('#lobbyStatus').getByText(/Access unavailable/).waitFor()
  assert.equal(await pointer(),'')
  assert.equal(await draft(),null)
  assert.equal(await returned.evaluate(() => window.previewed),false)
  assert.equal(await returned.locator('#feed').textContent(),'')
  assert.equal(await returned.locator('#projectName').textContent(),'')
  assert(await returned.locator('#findProjects').isVisible())
  assert(!JSON.stringify(requests).includes('Private unsent'))
  await capture(returned,'read-denied')
  assert.equal(requests.filter(x=>x.op==='invoke').length,5)
  assert.equal(requests.filter(item => item.text === interrupted).length,1)
  assert.equal(requests.filter(x=>x.op==='message').length,5)
  if (process.argv.includes('--compare-stdin')) {
    const fixture:Record<string,RequestBody> = JSON.parse(read(0))
    for (const item of Object.values(fixture)) {
      if (item.op === 'revoke') continue
      const found = requests.find(body => body.projectId && body.op === item.op)
      assert(found, item.op)
      const { projectId:project, sessionId:session, invitationId, userId, ...shape } = found
      assert.equal(project,projectId)
      if (item.op !== 'create') assert.equal(session,sessionId)
      assert.deepEqual(Object.keys(shape).sort(),Object.keys(item).sort())
      for (const key of Object.keys(item)) assert.equal(typeof shape[key],typeof item[key])
    }
    console.log('Session fixture fields and types match for create, invite, accept, message, read and presence.')
  }
  assert.deepEqual(errors,[])
  console.log(JSON.stringify({revision:JSON.parse(read(mac+'/package.json')).revision, messages:messages.length,
    actions:events.map(e=>e.kind),legacy:true,manualRetryAfterReload:true,duplicateMessages:0,
    agentRetry:{changedPinBeforeSendBlocked:true,changedRunBlocked:true,storageFailurePreservedId:true,
      unchangedRequestReused:true,duplicateInvocations:0},
    mobileOpening:{doneBeforeRestore:true,closeRetried:true,lateRestoreIgnored:true,denialBlocked:true,refreshRecovered:true},
    recipientChangesBlocked:['checkpoint','credentials','steer','unaddressed'],viewOnlyCleared:true,accessCleared:true,errors}))
}
run().finally(async()=>{ for (const b of browsers) await b.close(); service.close() })
