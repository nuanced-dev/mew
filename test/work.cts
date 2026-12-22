const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const { chromium }: typeof import('playwright') = require('playwright')
const { disposable }: import('./disposable.cts').Disposable = require('./disposable.cjs')
const server: import('node:http').Server = require('./preview.cjs')

async function testWork() {
  const browser = await chromium.launch({executablePath:process.env.MEW_TEST_CHROMIUM})
  const app = disposable()
  const errors: string[] = []
  try {
    server.listen(4178, '127.0.0.1')
    const { selected } = await app.invoke('homeAdd')
    await app.invoke('homeStart', { id:'home', prompt:'Plan today' })
    await app.invoke('homeStart', { id:selected, prompt:'Review fruit' })
    const child = await app.tool('dispatch_local', { project:selected, prompt:'Check pears' })
    const page = await browser.newPage()
    page.setDefaultTimeout(4000)
    page.on('pageerror', e => errors.push(e.message))
    let waiting = true
    await page.exposeFunction('demoHome', async (action: string, args: Record<string,unknown>) => {
      try {
        const value = structuredClone(await app.invoke(action, args))
        if (waiting) value.runs.find((r:{id:string}) => r.id === child.id)!.status = 'Question'
        return { value }
      } catch { return { error:true } }
    })
    await page.addInitScript(() => {
      sessionStorage.demo = JSON.stringify({connected:true,history:[{
        id:'example',project:'https://github.com/example/garden',prompt:'Inspect trees',status:'running',start:Date.now()+60000
      }]})
    })
    await page.goto('http://127.0.0.1:4178')
    await page.click('#workToggle')
    await page.getByText('Active work · 3').waitFor()
    const first = page.locator('#workList button').first()
    assert.match(await first.innerText(), /Check pears/)
    await first.click()
    await page.click('#backHome')
    assert.ok(await first.evaluate(el => el === document.activeElement))
    await page.click('#addToday')
    await page.fill('#todayDraft', '- One\n2. Two\n• Three\nFour')
    await page.press('#todayDraft','Enter')
    await page.getByText('Today 0/4').waitFor()
    await page.getByLabel('Mark done Two').click()
    await page.getByText('Today 1/4').waitFor()
    const title = page.getByLabel('Priority 1', {exact:true})
    await title.fill('Finish report')
    await title.press('Enter')
    await page.getByTitle('Finish report').waitFor()
    await page.reload()
    await page.click('#workToggle')
    await page.getByText('Today 1/4').waitFor()
    assert.equal(await title.inputValue(), 'Finish report')
    await page.getByText(/Also today/).click()
    await page.getByTitle('Four').waitFor()
    for (const [width, colorScheme] of [[390,'dark'],[1080,'light']] as const) {
      await page.setViewportSize({width,height:650})
      await page.emulateMedia({colorScheme})
      assert.ok(await page.evaluate(theme => document.documentElement.scrollWidth <= innerWidth &&
        document.querySelector('#send')!.getBoundingClientRect().bottom <= innerHeight &&
        getComputedStyle(document.documentElement).colorScheme === theme, colorScheme))
    }
    const { revision } = await app.tool('read_priorities')
    await app.tool('update_priorities', { revision, changes:[{action:'add',title:'Plan picnic'}] })
    await page.getByText('Today 1/5').waitFor()
    await page.click('#addToday')
    await page.fill('#todayDraft','x'.repeat(501))
    await page.click('#saveToday')
    await page.getByText(/couldn’t save/).waitFor()
    waiting = false
    await app.invoke('homeCancel', {id:child.id})
    await page.getByText('Active work · 2').waitFor()
    assert.deepEqual(errors, [])
    console.log('Active work, return focus, Today, reload, narrow and wide themes, error and cancellation passed')
  } finally { server.close(); app.close(); await browser.close() }
}
testWork()
