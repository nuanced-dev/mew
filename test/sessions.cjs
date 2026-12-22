// Run after building both verification artifacts. Only loopback and synthetic users.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const { chromium, webkit } = require('playwright')
const { randomUUID } = require('node:crypto')
const mac = process.argv[2] + '/Mew.app/Contents/Resources/app'
const ios = process.env.MOBILE_RESOURCES || 'out/ios/Build/Products/Debug-iphonesimulator/Mew.app'
const { cloud } = require(require('node:path').resolve(mac,'cloud.cjs'))
const read = file => fs.readFileSync(file, 'utf8')
const projectId = randomUUID(), sessionId = randomUUID(), invitationId = randomUUID()
const users = ['Sam','Lee'].map((login,i) => ({ login, userId:randomUUID(), role:i ? 'member':'owner', online:true }))
const messages = [], events = [], requests = [], receipts = new Map()
const pin = 'example/decoder@' + '1'.repeat(40)
const history = [{record:{kind:'goal',text:'Prove decoded deltas reconstruct exact bytes'}}]
const objectives = [1,2].map(() => ({kind:'checkpoint',runId:randomUUID(),checkpointId:randomUUID(),
  pin:'octocat/hello-world@' + '2'.repeat(40),command:'mew-agent',credential:'mew-openai'}))
history.push(...objectives.map(record=>({record})))
const second = randomUUID()
let deniedRead, missingRoute, legacy, nextTitle, saved = '', title, invited, joined, revoked, drop, offline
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
  const send = (response, code = 200) => {
    if (data.requestId && code === 200) receipts.set(data.requestId, response)
    if (drop && data.op === 'message') { drop = false; return res.destroy() }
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
  if (deniedRead && data.op === 'read') return send({},403)
  if (index && revoked) return send({},404)
  if (offline) return res.destroy()
  if (legacy && ['project','history'].includes(data.op)) return send({},400)
  if (data.op === 'project') {
    assert([sessionId,second].includes(data.sessionId))
    const {task,entry,revision} = data.request
    if (task === 'append') {
      assert.equal(revision,history.length)
      history.push({record:entry})
      return send({revision:history.length})
    }
    if (task === 'resume') {
      assert.equal(data.request.checkpointId,history.at(-1).record.checkpointId)
      return send({projectId,revision:history.length,checkpoint:history.at(-1).record,repository:{pin,files:['decoder.rtt']}})
    }
    assert.equal(task,'recover')
    return send({projectId,revision:history.length,history})
  }
  if (data.sessionId === second) {
    if (data.op === 'history') return send({events:[],execute:false,credentials:false})
    if (data.op === 'read') return send({people:[person],messages:[],cursor:0})
    assert.equal(data.op,'presence')
    return send({online:data.online})
  }
  if (data.op === 'checkpoint') return send({},400)
  if (receipts.has(data.requestId)) return send(receipts.get(data.requestId))
  const base = '/api/mew/v1/sessions'
  assert.equal(req.url,base)
  if (!['history','invoke','steer','cancel'].includes(data.op)) {
    assert.equal(data.projectId,projectId)
    assert.equal(req.method,'POST')
    if (data.op === 'list') return send({ sessions:title && (!index || invited)
      ? [{ sessionId, invitationId, title, accepted:!index || joined, role:person.role }, ...(nextTitle && !index ? [{sessionId:second,title:nextTitle,role:'owner',accepted:true}] : [])] : [] })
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
  if (data.op === 'history') return send({execute:true,credentials:true,events:events.slice(data.after)})
  const run = data.run || objectives.find(item=>item.checkpointId===data.checkpointId)?.runId
  assert(run)
  if (data.op === 'invoke') assert(!events.some(e=>e.run===run))
  function append(kind, actor, payload = {}) {
    events.push({ kind, actor, run, seq:events.length+1, data:payload, created:new Date().toISOString() })
  }
  append(data.op,person.userId,{ text:data.text })
  if (data.op === 'invoke' && !events.some(e => e.kind === 'running')) append('running')
  if (data.op === 'cancel') append('cancelled')
  send({receipt:events.at(-1)})
})
const browsers = [], errors = []
async function client(engine, width, height, mobile) {
  const browser = await engine.launch({ headless:true, executablePath:mobile ? process.env.WEBKIT : process.env.CHROME })
  browsers.push(browser)
  const page = await browser.newPage({ viewport:{width,height}, isMobile:mobile, reducedMotion:'reduce' })
  page.setDefaultTimeout(9000)
  page.on('pageerror',e => { errors.push(e.message); console.error(e.message) })
  const invoke = cloud({read:()=>({token:mobile?'lee':'sam',history:[]})}, null, (url,options) => {
    assert(url.startsWith('https://app.nuanced.dev/api/'))
    return fetch('http://127.0.0.1:' + service.address().port + new URL(url).pathname + new URL(url).search,options)
  })
  await page.exposeFunction('sessionCall', async args => {
    if (args.restore) return saved
    if (Object.hasOwn(args,'pin')) { saved = args.pin; return true }
    try { return {value:await invoke('session',args)} }
    catch(e) { return {status:e.status || 0, unsupported:e.unsupported} }
  })
  if (mobile) {
    await page.setContent(`<meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;font:17px system-ui}${read(ios+'/run-review.css')}${read(ios+'/sessions.css')}</style><body>
      <script>window.webkit={messageHandlers:{sessions:{postMessage:window.sessionCall}}};${read(ios+'/sessions.js')}
      ${read(ios+'/run-review.js')}</script>`)
  } else {
    const { composer } = require(require('node:path').resolve(mac,'preferences.cjs'))
    let profile = { history:[] }
    const store = { read:()=>profile, write:value=>{ profile=value } }
    await page.exposeFunction('privateStorage',(action,args)=>composer(store,action,args))
    await page.addInitScript(() => {
      window.mew = async (action,args) => {
        if (['saveSessionCache','sessionCache','preference','preferences','composerDrafts','saveComposerDraft','saveComposerDrafts'].includes(action))
          return {value:await window.privateStorage(action,args)}
        if (action === 'session') return window.sessionCall(args)
        const values = {
          openMarkdown:{name:'Scope.md',id:'scope',key:'scope',original:'# Delta reconstruction\n\nCompare exact bytes and length for decoded COPY and INSERT.'},
          state:{connected:true,history:[]}, list:[],
          localCheck:{accountLabel:'Example',models:[]},
          homeState:{selected:'home', projects:[{id:'home',name:'Home'},{id:'tools',name:'Tools',path:'/example/tools'}],
            today:{items:[],date:'2026-12-21'}, runs:[{project:'tools',id:'task',active:true,prompt:'Check the parser',status:'running',at:Date.now()}]}
        }
        return {value:values[action] || {}}
      }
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
async function capture(page,name) {
  assert(await page.evaluate(()=> Array.from(document.querySelectorAll('#sessions[open],#sessions .compose,#sessions .scroll'))
    .every(n=>n.scrollWidth<=n.clientWidth+1)))
  const inset = await page.evaluate(() => {
    const box = document.querySelector('#docsComposer .composer-shell')?.getBoundingClientRect()
    const rail = document.getElementById('compose').getBoundingClientRect()
    if (box?.width) return [box.left - rail.left,rail.right - box.right]
  })
  if (inset) {
    console.log(name, 'composer insets', inset)
    assert(Math.abs(inset[0]-inset[1]) <= 1)
  }
  await page.screenshot({path:(process.env.CAPTURES || 'evidence')+'/'+name+'.png'})
}
async function message(page,text,mode='message') {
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
  await new Promise(resolve => service.listen(0,'127.0.0.1',resolve))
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
  await b.getByText('Join · Delta reconstruction',{exact:false}).waitFor()
  await capture(b,'join')
  await b.getByText('Join · Delta reconstruction',{exact:false}).click()
  await b.locator('#feed').getByText(/wire decoding/).waitFor()
  await b.fill('#compose textarea','Private draft')
  assert(!JSON.stringify(requests).match(/Private draft|Personal note/))
  await message(b,'Keep the claim to decoded COPY and INSERT.')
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
  await a.click('#context summary')
  assert.match(await a.locator('#included').textContent(),/Sam.*wire decoding.*\nLee.*decoded COPY/)
  await capture(a,'recipient')
  await message(a,'Check the overlapping copy example.','invoke')
  assert.equal(await a.inputValue('#mode'),'message')
  assert.deepEqual(Object.keys(requests.find(r=>r.op==='invoke')).sort(),['checkpointId','op','projectId','requestId','sessionId','text'])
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
  const returned = await client(chromium,1080,760,false)
  await returned.getByText(/Delta reconstruction · owner/).click()
  await returned.getByText('Cancel queued').waitFor()
  await capture(returned,'mac')
  await returned.getByText('Stop',{exact:true}).click()
  await returned.locator('#feed').getByText(/cancelled/).waitFor()
  assert.deepEqual(events.map(e=>e.kind),['invoke','running','worker','steer','invoke','cancel','cancelled'])
  assert.equal(events[0].run,events[3].run)
  assert.equal(events[0].run,events[5].run)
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
  await b.addStyleTag({content:'body{font-size:23px}'})
  await b.waitForFunction(() => {
    const field = document.querySelector('#compose textarea')
    return field.clientHeight >= field.scrollHeight && !field.scrollTop
  })
  await capture(b,'large-dark')
  assert(!JSON.stringify(requests).match(/Private draft|Personal note|longer message/))
  await returned.click('#back')
  await returned.fill('#titleField','Follow-up')
  await returned.click('#create button')
  await returned.click('#projectLine')
  await returned.locator('#projectNotes').getByText(/Exclude wire/).waitFor()
  assert.match(await returned.locator('#projectNotes').textContent(),/check-decoder/)
  assert.equal(await returned.locator('#feed').textContent(),'')
  await capture(returned,'new-conversation')
  revoked = true
  await b.getByText(/Access unavailable/).waitFor()
  assert.equal(await b.locator('#feed').textContent(),'')
  assert.equal(await b.locator('#compose textarea').inputValue(),'')
  await capture(b,'revoked')
  await returned.keyboard.press('Escape')
  assert.equal(await returned.locator('#homeView .composer-textarea').inputValue(),'Personal note')
  assert.equal(saved,'')
  await returned.reload()
  await returned.locator('.shared-resume').waitFor()
  await capture(returned,'resume-home')
  await returned.getByRole('button',{name:'Writing',exact:true}).click()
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
  const key = projectId + ':' + second
  const pointer = () => returned.evaluate(async () => (await window.privateStorage('preferences')).sharedProject)
  const draft = () => returned.evaluate(key => window.privateStorage('sessionCache',{key}),key)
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
  await returned.evaluate(() => window.resumeShared())
  await returned.locator('#lobbyStatus').getByText(/Access unavailable/).waitFor()
  assert.equal(await pointer(),'')
  assert.equal(await draft(),null)
  assert.equal(await returned.locator('#feed').textContent(),'')
  assert.equal(await returned.locator('#projectName').textContent(),'')
  assert(await returned.locator('#findProjects').isVisible())
  assert(!JSON.stringify(requests).includes('Private unsent'))
  await capture(returned,'read-denied')
  assert.equal(requests.filter(x=>x.op==='invoke').length,2)
  assert.equal(requests.filter(x=>x.op==='message').length,4)
  if (process.argv.includes('--compare-stdin')) {
    const fixture = JSON.parse(read(0))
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
    actions:events.map(e=>e.kind),legacy:true,manualRetryAfterReload:true,duplicateMessages:0,accessCleared:true,errors}))
}
run().finally(async()=>{ for (const b of browsers) await b.close(); service.close() })
