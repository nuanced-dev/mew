// Usage: node test/document-restart.cjs <verification directory containing Mew.app>
// Separate host and browser processes. Synthetic provider, chooser and OS key store.
const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const { randomBytes }: typeof import('node:crypto') = require('node:crypto')
const fs: typeof import('node:fs') = require('node:fs')
const os: typeof import('node:os') = require('node:os')
const path: typeof import('node:path') = require('node:path')
const { chromium }: typeof import('playwright') = require('playwright')
const { startHost }: import('./fixtures/document-host.cts').Hosts = require('./fixtures/document-host.cjs')

const app = path.resolve(process.argv[2], 'Mew.app/Contents/Resources/app')
const ui = path.join(app, 'ui')
const target = process.env.CAPTURES
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-review-'))
const key = randomBytes(32)
const disk = path.join(profile, 'Release.md')
const phrase = 'Check the keyboard order.'
const replacement = 'Check both keyboard layouts.'
const comment = 'Confirm the wording with the team.'
const reply = 'Include external keyboards too.'
const lines = ['# Release notes', 'Confirm the final title.', ...Array(11).fill(phrase)]
const source = lines.join('\n\n')
const crlf = (text:string) => text.replaceAll('\n', '\r\n')
const errors: string[] = []
const hosts = new Set(), browsers = new Set()
import type {BrowserContext,Page,Locator} from 'playwright'
import type {Host} from './fixtures/document-host.cts'
// Globals provided by the packaged classic scripts inside page.evaluate.
declare const pendingWrite:boolean, dirty:boolean, switching:boolean, passage:unknown
declare const workspaceHost:{unsaved():boolean}
declare const draft:{value:string,setSelectionRange(start:number,end:number):void,replace(start:number,end:number,text:string):void}
declare const file:{key:string,original:string,review:{
  noteDrafts:{text:string}[],annotations:{messages:{text:string,edit:{status:string}}[]}[]
}}
declare function selection():{quote:string}
declare function $(id:string):HTMLElement
let host:Host|undefined, browser:BrowserContext|undefined, page:Page, calls = 0

async function stop() {
  await browser?.close()
  await host?.stop()
  browser = host = undefined
}
async function open(seed:boolean, colorScheme:'light'|'dark') {
  await stop()
  host = await startHost(profile, key, seed, app)
  hosts.add(host!.pid)
  browser = await chromium.launchPersistentContext(path.join(profile, 'browser'), {
    headless:true, executablePath:process.env.CHROME,
    viewport:{ width:1080, height:760 }, colorScheme, reducedMotion:'reduce',
    args:['--disable-background-networking', '--disable-component-update'], serviceWorkers:'block'
  })
  const cdp = await browser.browser()!.newBrowserCDPSession()
  browsers.add((await cdp.send('SystemInfo.getProcessInfo')).processInfo.find(p => p.type === 'browser')!.id)
  page = browser.pages()[0]
  page.setDefaultTimeout(7000)
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== 'http://localhost' || !/^\/(chunks\/)?[\w.-]+\.(js|css|html|png|svg)$/.test(url.pathname)) {
      errors.push('Unexpected URL')
      return route.abort()
    }
    const file = path.join(ui, url.pathname)
    if (url.pathname !== '/index.html') return route.fulfill({ path:file })
    return route.fulfill({ contentType:'text/html', body:fs.readFileSync(file, 'utf8')
      .replaceAll('__EDITOR_NONCE__', randomBytes(24).toString('base64')) })
  })
  const state = {
    selected:'home', projects:[{id:'home',name:'Home'}], today:{items:[],revision:1},
    runs:[{id:'release',name:'Home',project:'home',prompt:'Open the release notes',
      output:'Review the checklist in `Release.md`.',status:'completed',at:Date.now()}]
  }
  await page.exposeFunction('mew', async (action: string, args: Record<string,unknown>) => {
    if (action === 'list' || action === 'homeSkills') return {value:[]}
    if (action === 'localCheck' || action === 'localState')
      return {value:{accountLabel:'Connected',status:'Connected',models:[{id:'gpt-5.5',name:'GPT-5.5',efforts:['high']}]}}
    if (action === 'homeStart') {
      calls++
      assert(typeof args.prompt === 'string' && args.revisionId && !args.writable && args.id === 'home')
      state.runs.push({ ...args, prompt:args.prompt, project:'home', name:'Home', id:'edit', output:replacement,
        status:'completed', at:Date.now() })
      return {value:state}
    }
    if (action === 'homeState') return {value:state}
    const reply = await host!.call(action,args) as {reload?:boolean}
    if (reply.reload) await page.reload()
    return reply
  })
  await page.goto('http://localhost/index.html')
  await page.click('.mew-artifact')
  await page.waitForSelector('.cm-content:focus')
}
async function capture(name:string) {
  if (!target) return
  fs.mkdirSync(target, {recursive:true})
  const file = path.join(target, name + '.png')
  assert(!fs.existsSync(file))
  await page.screenshot({path:file})
}
async function select(line:string, index:number) {
  await page.locator('.cm-line').filter({hasText:line}).nth(index).click()
  await page.keyboard.press('Meta+ArrowLeft')
  await page.keyboard.press('Meta+Shift+ArrowRight')
  await page.waitForSelector('#suggest:visible')
  assert.equal(await page.evaluate(() => selection().quote),line)
}
async function saved(count:number) {
  await page.waitForFunction(n => !pendingWrite && !dirty && (file.review?.noteDrafts?.length || 0) === n, count)
}
const editor = () => page.locator('#fileEditor')
const accept = () => editor().getByRole('button', {name:/^Accept( edit)?$/}).first()
const commentInput = () => page.getByLabel('Comment on this passage')
const replyInput = () => page.getByLabel('Reply in thread: Suggested revision',{exact:true})
async function checkComposerRecovery() {
  const field = page.locator('#homeView .composer-textarea')
  const retry = page.getByRole('button',{name:'Retry draft save',exact:true})
  const text = 'Keep this draft in Home.'
  await host!.call('failStorage',true)
  await field.fill(text)
  await retry.waitFor()
  assert.equal(await retry.getAttribute('aria-describedby'),'notice')
  assert(await retry.evaluate(button => {
    const box = button.getBoundingClientRect()
    return box.height >= 30 && box.bottom <= innerHeight - 12 && getComputedStyle(button).borderTopStyle === 'solid'
  }))
  await field.evaluate((node:HTMLTextAreaElement) => node.setSelectionRange(2,10,'backward'))
  await retry.click()
  await page.waitForFunction(() => !$('retryDraft').ariaDisabled)
  assert(await field.evaluate(node => node === document.activeElement))
  for (let i = 0; i < 16 && !await retry.evaluate(node => node === document.activeElement); i++)
    await page.keyboard.press('Tab')
  assert(await retry.evaluate(node => node === document.activeElement && node.matches(':focus-visible')))
  await capture('composer-storage-failed')
  await host!.call('failStorage',false)
  await page.keyboard.press('Enter')
  await retry.waitFor({state:'hidden'})
  assert.deepEqual(await field.evaluate((node:HTMLTextAreaElement) =>
    [node === document.activeElement,node.value,node.selectionStart,node.selectionEnd,node.selectionDirection]),
    [true,text,2,10,'backward'])
  assert.deepEqual((await host!.call('composerDrafts') as {value:string[][]}).value.map(row => row.slice(1,3)),[[text,null]])
  await field.fill('')
  await page.waitForFunction(() => !workspaceHost.unsaved())
}
async function retryDraft(input:Locator, text:string, count:number, keyboard:boolean) {
  await host!.call('failStorage',true)
  await input.fill(text)
  await page.waitForSelector('#checkpoint[data-tone=error]')
  const retry = page.getByRole('button',{name:'Retry saving',exact:true})
  assert.equal(await retry.getAttribute('aria-describedby'),'checkpoint')
  assert.match(await page.innerText('#checkpoint'), /copies omit comments and replies/)
  await page.locator('#fileFacts .save-dirty').waitFor()
  assert.equal(await input.inputValue(),text)
  assert(await input.evaluate(node => document.activeElement === node))
  await input.evaluate((node:HTMLTextAreaElement) => node.setSelectionRange(2,6,'backward'))
  // A second failure must not dismiss the inline draft or steal its caret.
  await retry.click()
  await page.waitForFunction(() => dirty && !pendingWrite)
  assert(await input.evaluate(node => document.activeElement === node))
  assert.equal(await input.inputValue(),text)
  if (keyboard) {
    await page.locator('#homeView .composer-textarea').focus()
    for (let i = 0; i < 16 && !await retry.evaluate(node => node === document.activeElement); i++)
      await page.keyboard.press('Tab')
    assert(await retry.evaluate(node => node === document.activeElement && node.matches(':focus-visible')))
    await capture('comment-storage-failed')
  } else await capture('reply-storage-failed')
  await host!.call('failStorage',false)
  if (keyboard) await retry.press('Enter')
  else await retry.click()
  await saved(count)
  assert(await retry.isHidden())
  await page.locator('#fileFacts .save-saved').waitFor()
  assert.deepEqual(await input.evaluate((node:HTMLTextAreaElement) =>
    [node === document.activeElement,node.selectionStart,node.selectionEnd,node.selectionDirection]),[true,2,6,'backward'])
  assert.equal(await page.evaluate(() => file.review.noteDrafts.at(-1)!.text),text)
}
async function openNotes() {
  await page.click('#fileToggle')
  const notes = page.locator('#unsentNotes')
  await notes.waitFor()
  if (!await notes.evaluate((n:HTMLDetailsElement) => n.open)) await notes.locator('summary').click()
}
async function checkReturnToPassage(marker:Locator,add:Locator) {
  // Reversing through a tall reply used to put keyboard focus behind
  // the dialog, including on an actionable inline edit.
  const visibleTarget = (node:Element) => {
    const box = node.getBoundingClientRect()
    return node.contains(document.elementFromPoint(box.x + box.width/2,box.y + box.height/2))
  }
  const message = 'Check the return path.\nInclude the keyboard.\nKeep this reply.'
  await marker.evaluate(node => node.scrollIntoView({block:'center'}))
  await marker.press('Enter')
  await replyInput().fill(message)
  await saved(1)
  assert(await add.evaluate(visibleTarget))
  for (let i = 0; i < 10 && !await add.evaluate(node => node === document.activeElement); i++)
    await page.keyboard.press('Shift+Tab')
  assert(await add.evaluate(node => node.matches(':focus-visible')))
  await replyInput().waitFor({state:'hidden'})
  for (const action of ['reject','accept']) {
    await page.keyboard.press('Shift+Tab')
    const button = editor().locator('button.sg-edit-' + action)
    assert(await button.evaluate(node => node.matches(':focus-visible')))
    assert(await button.evaluate(visibleTarget))
  }
  for (let i = 0; i < 3; i++) await page.keyboard.press('Tab')
  assert(await marker.evaluate(node => node.matches(':focus-visible')))
  await page.keyboard.press('Enter')
  assert.equal(await replyInput().inputValue(),message)
  await replyInput().fill('')
  await saved(0)
  await marker.press('Escape')
}
async function checkCommentTargets() {
  // The original selection is still active when the suggestion arrives.
  // Click both gutter controls, then open each thread on this same line.
  const add = page.getByRole('button',{name:'Add comment',exact:true})
  const marker = (name:string) => page.getByRole('button',{name:'Comment: '+name,exact:true})
  const suggestion = 'Suggested revision'
  const extra = 'Check the wording too.'
  await add.waitFor()
  const original = await page.evaluate(() => selection())
  // The selection ends beside the replacement, even as it wraps. A stale
  // comment button here would appear to belong to an earlier occurrence.
  for (const [width,height] of [[544,448],[1080,760]]) {
    await page.locator('#homeView .composer-textarea').focus()
    await page.setViewportSize({width,height})
    await page.waitForFunction(() => {
      const box = document.querySelector('.selection-comment')?.getBoundingClientRect()
      const last = [...document.querySelectorAll('.cm-line .sg-ins')].at(-1)?.getBoundingClientRect()
      return box && last && Math.abs(box.y + box.height/2 - last.y - last.height/2) < 2
    })
    assert.deepEqual(await page.evaluate(() => selection()),original)
    assert(await page.locator('#homeView .composer-textarea:focus').isVisible())
    if (width === 544) await checkReturnToPassage(marker(suggestion),add)
  }
  await marker(suggestion).click()
  await replyInput().waitFor()
  await marker(suggestion).click()
  await add.click()
  await commentInput().fill(extra)
  await commentInput().press('Enter')
  await saved(0)
  await marker(extra).waitFor()
  for (const name of [suggestion,extra]) {
    await marker(name).click()
    await editor().getByRole('dialog',{name,exact:true}).waitFor()
  }
  await marker(extra).click()
  // A center click alone can succeed even if the other thread owns most
  // of the target. Verify the actual dialog at the edges of both buttons.
  await page.setViewportSize({width:544,height:448})
  for (const colorScheme of ['light','dark'] as const) {
    await page.emulateMedia({colorScheme,forcedColors:'active'})
    await marker(suggestion).evaluate(node => node.scrollIntoView({block:'center'}))
    for (const name of [suggestion,extra]) {
      const visible = await marker(name).evaluate(button => {
        const mark = getComputedStyle(button,'::after')
        return mark.borderTopStyle === 'solid' && parseFloat(mark.borderTopWidth) > 0 &&
          mark.borderTopColor !== getComputedStyle(button).backgroundColor
      })
      assert(visible, name+' needs a visible marker in forced colors')
      const button = marker(name)
      for (const [dx,dy] of [[-6,0],[6,0],[-12,-12],[12,12],[0,-12],[0,12]]) {
        const box = await button.boundingBox()
        assert(box && box.width >= 26 && box.height >= 26)
        await page.mouse.click(box.x + box.width/2 + dx,box.y + box.height/2 + dy)
        const dialog = editor().getByRole('dialog',{name,exact:true})
        await dialog.waitFor()
        assert(await dialog.evaluate(node => {
          const bounds = node.closest('.document-scroll')!.getBoundingClientRect()
          const r = node.getBoundingClientRect()
          return r.left >= bounds.left && r.right <= bounds.right && r.top >= bounds.top && r.bottom <= bounds.bottom
        }))
        await button.press('Escape')
        await dialog.waitFor({state:'hidden'})
      }
    }
  }
  await page.keyboard.press('Shift+Tab')
  assert(await marker(suggestion).evaluate(node => node === document.activeElement && node.matches(':focus-visible')))
  await page.keyboard.press('Enter')
  await replyInput().focus()
  assert(await replyInput().evaluate(input => {
    const field = getComputedStyle(input)
    return field.borderTopWidth === '0px' && getComputedStyle(input.parentElement!).outlineStyle === 'solid'
  }))
  await marker(suggestion).click()
  await page.setViewportSize({width:1080,height:760})
  await page.emulateMedia({colorScheme:'dark',forcedColors:'none'})
}
async function checkStale() {
  // Keep the original quote at the same apparent position, but change which
  // occurrence it belongs to. Neither inline nor popover may offer Accept.
  await page.locator('.cm-content').press('Meta+Home')
  await page.keyboard.insertText(phrase+'\n\n')
  await page.waitForFunction(() => ![...document.querySelectorAll<HTMLButtonElement>('#fileEditor button')].some(button =>
    /^(Accept|Accept edit)$/.test(button.textContent.trim()) && !button.disabled))
  const marker = page.getByRole('button', { name:'Comment: Suggested revision', exact:true })
  await marker.waitFor()
  if (await marker.getAttribute('aria-expanded') === 'false') await marker.click()
  await editor().locator('[role=dialog] .sg-edit button.is-primary:disabled').waitFor({state:'attached'})
  await editor().locator('button.sg-edit-accept:disabled').waitFor({state:'attached'})
  await editor().getByText(/passage changed/i).first().waitFor()
  assert.equal(await editor().getByRole('button',{name:/^Accept/,disabled:false}).count(),0)
  const disabled = editor().locator('button.sg-edit-accept, .sg-edit button.is-primary')
  assert(await disabled.count() >= 2, 'Both inline and popover controls are covered')
  for (const node of await disabled.all()) {
    assert(await node.isDisabled())
    await node.evaluate((n:HTMLElement) => { n.focus(); n.click() })
    assert(!await node.evaluate(n => n === document.activeElement))
  }
  assert(await page.locator('#replace').isHidden())
  assert.equal(await page.evaluate(() => draft.value), phrase+'\n\n'+source)
  await capture('stale-review')
  await marker.click()
  await page.click('#undo')
  await page.waitForFunction(text => draft.value === text, source)
  await accept().waitFor()
  assert(await accept().isEnabled())
}

async function checkReadingPreferences() {
  for (const [size, pixels] of [['Large',17], ['Compact',12], ['Default',13]] as const) {
    await page.keyboard.press('Meta+,')
    await page.waitForSelector('#close:focus')
    await page.selectOption('#textSize',size)
    await page.waitForFunction(value => document.body.dataset.size === value,size)
    await page.keyboard.press('Escape')
    await page.waitForSelector('#homeView .composer-textarea:focus')
    const sizes = await page.evaluate(() =>
      ['.chat-message-user','.chat-message-assistant .assistant-markdown','.composer-textarea']
        .map(selector => getComputedStyle(document.querySelector('#homeView ' + selector)!).fontSize))
    assert.deepEqual(sizes,Array(3).fill(pixels+'px'))
    const copy = page.locator('#homeView .message-copy-button').first()
    assert(await copy.evaluate(el => getComputedStyle(el).transitionDuration.split(',').every(t => !parseFloat(t))))
  }
  await page.getByRole('button',{name:'Open document',exact:true}).press('Enter')
  await page.waitForSelector('.cm-content:focus')
}

async function checkTranscriptGrowth() {
  // Simulate a queued scroll arriving between a final row growing and the
  // resize notification. The same event while reading must not pull us down.
  const result = await page.locator('#homeView .chat-log').evaluate(async log => {
    const column = log.firstElementChild as HTMLElement
    const original = column.style.minHeight
    const paint = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
    const height = log.clientHeight * 3
    const gap = () => log.scrollHeight - log.clientHeight - log.scrollTop
    const grow = async (pixels:number) => {
      column.style.minHeight = height + pixels + 'px'
      log.dispatchEvent(new Event('scroll'))
      await paint()
    }
    try {
      column.style.minHeight = height + 'px'
      await paint()
      const start = gap()
      await grow(21)
      const followed = gap()
      log.scrollTop -= 24
      await paint()
      const reading = log.scrollTop
      await grow(42)
      return { start, followed, moved:log.scrollTop - reading, gap:gap() }
    } finally {
      column.style.minHeight = original
      await paint()
    }
  })
  assert.deepEqual(result,{start:0,followed:0,moved:0,gap:45})
  assert(await page.locator('.cm-content:focus').isVisible())
}

async function run() {
  fs.writeFileSync(disk,crlf(source))
  await open(true,'light')
  await checkTranscriptGrowth()
  const fileKey = await page.evaluate(() => file.key)
  await checkReadingPreferences()
  await checkComposerRecovery()
  assert.equal(await page.evaluate(() => file.key),fileKey)
  await select(phrase,5)
  await page.click('#suggest')
  await page.waitForSelector('#homeView .composer-send:enabled')
  await page.locator('#homeView .composer-textarea').press('Enter')
  await accept().waitFor()
  await checkStale()
  const marker = page.getByRole('button',{name:'Comment: Suggested revision', exact:true})
  if (await marker.getAttribute('aria-expanded') === 'false') await marker.click()
  await retryDraft(replyInput(),reply,1,false)
  await capture('reply-draft')
  await select(lines[1],0)
  await page.getByRole('button',{name:'Add comment'}).click()
  await page.setViewportSize({width:680,height:560})
  await page.emulateMedia({colorScheme:'dark'})
  await retryDraft(commentInput(),comment,2,true)
  await page.setViewportSize({width:1080,height:760})
  await page.emulateMedia({colorScheme:'light'})
  await openNotes()
  await capture('comment-draft')
  assert.equal(fs.readFileSync(disk,'utf8'),crlf(source))
  await open(false,'dark')
  assert.equal(hosts.size,2)
  assert.equal(browsers.size,2)
  assert.equal(await page.evaluate(() => file.key),fileKey)
  await saved(2)
  await openNotes()
  assert.equal(await page.locator('#unsentList p').count(),2)
  await capture('both-recovered')
  await page.getByText('Select passage to comment',{exact:true}).click()
  await page.getByRole('button',{name:'Add comment'}).click()
  assert.equal(await commentInput().inputValue(),comment)
  await capture('comment-restored')
  await commentInput().press('Enter')
  await saved(1)
  await openNotes()
  await page.getByText('Open reply',{exact:true}).click()
  await page.waitForSelector('#fileEditor .sg-reply-input:focus')
  assert.equal(await replyInput().inputValue(),reply)
  assert(await page.locator('#selectionActions').isHidden())
  await capture('reply-restored')
  await replyInput().press('Enter')
  await saved(0)
  await accept().click()
  const expected = lines.with(7,replacement).join('\n\n')
  await page.waitForFunction(text => draft.value === text,expected)
  assert.equal(fs.readFileSync(disk,'utf8'),crlf(source))
  await page.keyboard.press('Meta+s')
  await page.waitForFunction(() => !switching && file.original === draft.value)
  assert.equal(fs.readFileSync(disk,'utf8'),crlf(expected))
  await open(false,'light')
  assert.equal(hosts.size,3)
  assert.equal(browsers.size,3)
  await saved(0)
  const posted = await page.evaluate(() => file.review.annotations.flatMap(t => t.messages.map(m => m.text)))
  assert.equal(posted.filter(t => t === reply).length,1)
  assert.equal(posted.filter(t => t === comment).length,1)
  assert.equal(await editor().getByRole('button',{name:/^Accept/}).count(),0)
  await capture('saved-reopened')
  await page.keyboard.press('Meta+,')
  page.once('dialog', async prompt => {
    assert.match(prompt.message(),/Signing out removes/)
    await prompt.accept()
  })
  await page.click('#out')
  await page.waitForSelector('#sign:visible')
  assert.equal((await host!.call('state') as {value:{connected:boolean}}).value.connected,false)
  assert(!fs.readdirSync(path.join(profile,'dev.nuanced.mew')).some(n => n.startsWith('writing-')))
  assert.equal(fs.readFileSync(disk,'utf8'),crlf(expected))
  await open(true,'dark')
  assert.notEqual(await page.evaluate(() => file.key),fileKey)
  assert.equal(await page.evaluate(() => file.review),undefined)
  assert((await host!.call('recoverMarkdown',{key:fileKey}) as {error?:string}).error)
  assert.equal(calls,1)
  // A fresh account can reject even when Accept is invalid. The skipped
  // Accept action must not be reachable from the keyboard or by a stale click.
  await select(phrase,1)
  await page.click('#suggest')
  await page.waitForSelector('#homeView .composer-send:enabled')
  await page.locator('#homeView .composer-textarea').press('Enter')
  await accept().waitFor()
  await checkCommentTargets()
  await page.locator('.cm-content').press('Meta+Home')
  await page.keyboard.insertText(phrase+'\n\n')
  const reject = editor().locator('button.sg-edit-reject')
  await reject.waitFor()
  assert.equal(await editor().getByRole('button',{name:/^Accept/,disabled:false}).count(),0)
  await reject.focus()
  await page.keyboard.press('Shift+Tab')
  assert(!await page.evaluate(() => document.activeElement!.matches('.sg-edit-accept, .sg-edit button.is-primary')))
  await reject.press('Enter')
  await page.waitForFunction(() => !passage && file.review.annotations[0].messages[0].edit.status === 'rejected')
  await saved(0)
  assert.equal(await page.evaluate(() => draft.value), phrase+'\n\n'+expected)
  assert.equal(fs.readFileSync(disk,'utf8'),crlf(expected))
  assert.equal(calls,2)
  await capture('keyboard-rejected')
  // Select and remove the text in one frame, before the old endpoint can
  // be measured. Undo must preserve the draft without touching the file.
  await page.evaluate(() => {
    draft.setSelectionRange(0,draft.value.length)
    draft.replace(0,draft.value.length,'')
  })
  await editor().locator('.sg-dot-row.is-detached .sg-dot').first().waitFor()
  assert.equal(await page.evaluate(() => draft.value),'')
  await page.click('#undo')
  await page.waitForFunction(text => draft.value === text,phrase+'\n\n'+expected)
  await saved(0)
  assert.equal(fs.readFileSync(disk,'utf8'),crlf(expected))
  assert.deepEqual(errors,[])
  console.log(JSON.stringify({ revision:require(path.join(app,'package.json')).revision,
    hosts:hosts.size, browsers:browsers.size, isolatedStorage:true, restored:['comment','suggestion reply'],
    storageFailureRecovered:true, composerRetryFocus:true, explicitRetries:['pointer','keyboard'],
    staleAcceptBlocked:true, keyboardReject:true, reverseReviewFocus:true, distinctCommentTargets:true, forcedColorMarkers:true, crlfPreserved:true,
    transcriptGrowth:true, reducedMotion:true, readingSizes:[12,13,17],
    exactOccurrence:6, total:11, signOutCleared:true, errors }))
}
run().catch(error => { console.error(error); process.exitCode = 1 }).finally(async () => {
  await stop()
  fs.rmSync(profile,{recursive:true,force:true})
})
