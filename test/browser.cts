const server: import('node:http').Server = require('./preview.cjs')
const { chromium }: typeof import('playwright') = require('playwright')
async function run() {
  server.listen(4178, '127.0.0.1')
  const browser = await chromium.launch({executablePath:process.env.MEW_TEST_CHROMIUM})
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 760 },
      recordVideo: process.env.MEW_NO_VIDEO ? undefined : { dir: 'evidence', size: { width: 1080, height: 760 } } })
    page.on('pageerror', e => console.error(e.message))
    page.setDefaultTimeout(8000)
    await page.goto('http://127.0.0.1:4178')
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
      value:{writeText:async () => { throw Error('Clipboard unavailable') }}
    }))
    await page.click('#sign')
    const code = page.getByLabel('Device code', {exact:true})
    await code.waitFor()
    if (await code.textContent() !== 'DEMO' || await page.textContent('#account') === 'DEMO')
      throw Error('Expected a separate device code')
    await page.getByRole('button', {name:'Copy code'}).press('Enter')
    await page.getByText(/Press ⌘C/).waitFor()
    if (await page.evaluate(() => getSelection()?.toString()) !== 'DEMO')
      throw Error('Expected the device code selected for manual copy')
    page.once('dialog', dialog => dialog.accept())
    await page.click('#openPairing')
    await page.click('#ready')
    await page.locator('#composer').click({ position: { x: 100, y: 10 } })
    if (!await page.locator('#prompt:focus').count()) throw Error('Composer gap did not focus the prompt')
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await page.setViewportSize({ width: 390, height: 724 })
      await page.fill('#prompt', 'First line\nSecond line\nThird line')
      const fits = await page.evaluate(theme => {
        const prompt = document.querySelector('#prompt')!
        const messages = document.querySelector('#messages')!
        return getComputedStyle(document.documentElement).colorScheme === theme &&
          prompt.getBoundingClientRect().left === messages.getBoundingClientRect().left &&
          prompt.scrollHeight <= prompt.clientHeight && document.documentElement.scrollWidth <= innerWidth
      }, colorScheme)
      if (!fits) throw Error('Narrow composer layout failed in ' + colorScheme)
    }
    await page.setViewportSize({ width: 1080, height: 760 })
    await page.click('#project')
    await page.fill('#url', 'https://github.com/octocat/Hello-World')
    await page.click('#add')
    await page.fill('#prompt', 'Read the sample README')
    await page.click('#send')
    await page.getByText('Reading the example README…').waitFor()
    await page.reload()
    await page.click('[data-pane=Recent]')
    await page.getByText(/Hello World!/).waitFor()
    await page.keyboard.press('Escape')
    await page.fill('#prompt', 'Check again')
    await page.click('#send')
    await page.getByText('Cancel run').last().click()
    await page.getByText(/· cancelled/).waitFor()
    await page.click('[data-pane=Settings]')
    await page.screenshot({ path: 'evidence/home.png' })
    await page.click('[data-pane=Writing]')
    await page.click('#openFile')
    await page.fill('#draft', 'Example document')
    await page.locator('#draft').selectText()
    await page.click('#discuss')
    if (!(await page.inputValue('#prompt')).includes('> Example document')) throw Error('Missing selection')
    await page.keyboard.press('Escape')
    await page.click('[data-pane=Writing]')
    if (await page.inputValue('#draft') !== 'Example document') throw Error('Lost draft')
    await page.close()
    console.log('Passed simulated onboarding, start, progress, reload, reconnect, result and cancellation')
  } finally { await browser.close(); server.close() }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
