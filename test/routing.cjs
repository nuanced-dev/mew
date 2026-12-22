// Exercise the actual renderer, Home supervisor and cloud client. No live account or worker.
const assert = require('node:assert/strict')
const { resolve } = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('playwright')
const { disposable } = require('./disposable.cjs')
const { cloud } = require('../cloud.cjs')

async function check() {
  const browser = await chromium.launch({ executablePath: process.env.MEW_TEST_CHROMIUM })
  let app = disposable()
  try {
    let session = { token: 'fixture', history: [] }
    let offline = false
    const posts = [], errors = []
    const repository = 'https://github.com/example/Orchard'
    let api = cloud({ read: () => session, write: value => { session = value } }, () => {}, async (url, options) => {
      if (url.endsWith('/runs')) {
        if (!options.body) return Response.json({ runs: [] })
        posts.push(JSON.parse(options.body))
        if (offline) throw Error()
        return Response.json({ id: 'run-' + posts.length })
      }
      return Response.json({ status: 'running' })
    })
    const page = await browser.newPage({ viewport: { width: 680, height: 620 } })
    page.on('pageerror', error => errors.push(error.message))
    page.setDefaultTimeout(4500)
    await page.exposeFunction('mew', async (action, args) => {
      try {
        if (action === 'logout') { app.close(); app = disposable() }
        if (action.endsWith('Markdown')) return { value: await app.edit(action, args) }
        return { value: await (action.startsWith('home') ? app.invoke(action, args) : api(action, args)) }
      } catch { return { error: true } }
    })
    await page.goto(pathToFileURL(resolve('ui/index.html')).href)
    const prompt = page.locator('#prompt')
    const send = async text => {
      await prompt.fill(text)
      await prompt.press('Control+Enter')
    }
    await prompt.waitFor()
    assert.equal(await page.locator('#composer select').count(), 0)
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme })
      await prompt.focus()
      await prompt.press('Tab')
      await page.locator('#project:focus').waitFor()
      await page.keyboard.press('Enter')
      await page.locator('#Projects').waitFor()
      await page.keyboard.press('Escape')
      await page.locator('#prompt:focus').waitFor()
      assert.deepEqual(await prompt.evaluate(el => [getComputedStyle(el).padding, getComputedStyle(document.body).backgroundColor,
        el.getBoundingClientRect().left === document.querySelector('#messages').getBoundingClientRect().left]),
      ['0px', colorScheme === 'light' ? 'rgb(245, 246, 250)' : 'rgb(15, 16, 20)', true])
    }
    await send('Plan today')
    await page.getByText('Home · Local · Running').waitFor()
    await page.locator('#messages .question').first().selectText()
    await page.evaluate(() => syncHome())
    assert.equal(await page.evaluate(() => getSelection().toString()), 'Plan today')
    assert.ok(await app.tool('read_priorities'))
    await send('Keep planning')
    await page.getByText(/↳ Keep planning/).waitFor()
    await page.click('#project')
    await page.click('#folder')
    await page.locator('#project', { hasText: 'Orchard' }).waitFor()
    await prompt.fill('private folder draft')
    await page.click('#project')
    await page.fill('#url', repository)
    await page.click('#add')
    await page.click('#send')
    await page.locator('#notice', { hasText: 'draft' }).waitFor()
    assert.equal(posts.length, 0)
    await prompt.fill('')
    await send('Public task')
    await page.getByText(/Cloud · running/).waitFor()
    assert.deepEqual(posts, [{ project: repository, prompt: 'Public task', requestId: posts[0].requestId }])
    await page.reload()
    await page.getByText(/Cloud · running/).waitFor()
    await page.getByText(/Home · Local/).waitFor()
    assert.match(await page.locator('#messages > div').first().innerText(), /Plan today/)
    offline = true
    await send('Second public task')
    await page.locator('#again').waitFor()
    await page.click('#project')
    await page.getByRole('button', { name: 'Orchard', exact: true }).click()
    await page.keyboard.press('Escape')
    await prompt.fill('')
    await send('Read folder')
    await page.getByText('Orchard · Local · Running').waitFor()
    assert.equal(posts.length, 2)
    await prompt.fill('local next turn')
    offline = false
    await page.click('#again')
    await page.locator('#retry').waitFor({ state: 'hidden' })
    assert.deepEqual(posts[1], posts[2])
    assert.equal(await prompt.inputValue(), 'local next turn')
    await page.getByText('Cancel local task').last().click()
    await page.getByText('Orchard · Local · interrupted').waitFor()
    await page.click('#project')
    await page.getByText('Execution · Local').click()
    await page.getByLabel('Public GitHub repository for cloud messages').fill(repository)
    await page.getByText('Use cloud for messages').click()
    await page.locator('#project', { hasText: 'GitHub' }).waitFor()
    await page.reload()
    await page.locator('#project', { hasText: 'GitHub' }).waitFor()
    await send('Override')
    await page.locator('#messages .question', { hasText: 'Override' }).waitFor()
    assert.equal(posts.at(-1).prompt, 'Override')
    await page.click('[data-pane=Writing]')
    await page.click('#openFile')
    await page.locator('#draft').selectText()
    await page.click('#discuss')
    await page.locator('#project', { hasText: 'Home' }).waitFor()
    assert.match(await prompt.inputValue(), /pear trees/)
    assert.equal(posts.length, 4)
    await page.click('#project')
    await page.getByRole('button', { name: 'Orchard', exact: true }).click()
    await page.keyboard.press('Escape')
    await page.click('#send')
    await page.locator('#notice', { hasText: 'Writing passages stay local' }).waitFor()
    assert.equal(posts.length, 4)
    page.on('dialog', dialog => dialog.accept())
    await page.click('[data-pane=Settings]')
    await page.click('#out')
    await page.locator('#welcome').waitFor()
    assert.equal(session, null)
    assert.equal(await page.locator('#messages > div').count(), 0)
    session = { token: 'other', history: [] }
    app.disconnected = true
    // Recreate the isolated cloud client at the new account boundary.
    api = cloud({ read: () => session, write: value => { session = value } }, () => {}, async (_, options) => {
      if (options.body) posts.push(options.body)
      return Response.json({ runs: [] })
    })
    await page.reload()
    await prompt.waitFor()
    assert.equal(await page.locator('#project').innerText(), 'Home')
    assert.equal(await page.locator('#localProjects button').count(), 1)
    await send('Local only')
    await page.locator('#notice', { hasText: 'connect ChatGPT' }).waitFor()
    assert.equal(await prompt.inputValue(), 'Local only')
    assert.equal(posts.length, 4)
    assert.deepEqual(errors, [])
    console.log('Passed isolated Home routing, steering, retry, project settings, Writing and logout')
  } finally { app.close(); await browser.close() }
}
check().catch(error => { console.error(error); process.exitCode = 1 })
