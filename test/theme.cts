const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const { chromium }: typeof import('playwright') = require('playwright')
const server: import('node:http').Server = require('./preview.cjs')

async function check() {
  const browser = await chromium.launch({executablePath:process.env.MEW_TEST_CHROMIUM})
  server.listen(4178, '127.0.0.1')
  try {
    const page = await browser.newPage({ colorScheme: 'light' })
    await page.goto('http://127.0.0.1:4178')
    const colors = {
      light: ['rgb(245, 246, 250)', 'rgb(98, 98, 220)', 'rgb(255, 255, 255)', 'rgb(62, 67, 80)'],
      dark: ['rgb(15, 16, 20)', 'rgb(132, 132, 240)', 'rgb(23, 25, 34)', 'rgb(195, 200, 213)']
    }
    for (const colorScheme of ['light', 'dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      const actual = await page.evaluate(() => {
        const style = (selector:string) => getComputedStyle(document.querySelector(selector)!)
        return [style('body').backgroundColor, style('#sign').backgroundColor,
          style('main').backgroundColor, style('#draft').color]
      })
      assert.deepEqual(actual, colors[colorScheme])
    }
    console.log('Passed system palette changes without reloading')
  } finally { await browser.close(); server.close() }
}
check().catch(error => { console.error(error); process.exitCode = 1 })
