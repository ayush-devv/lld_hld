// Smoke check against the running studio (default 4400) with the REAL claude: open the page, wait, print the terminal
// and the Claude state. Sends no prompt (no plan usage). Usage: node test/smoke-real.mjs [port]
import { chromium } from 'playwright-core'

const port = Number(process.argv[2] || 4400)
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 })
await page.goto(`http://127.0.0.1:${port}`)
await page.waitForFunction(() => window.studioReady, null, { timeout: 30000 })
for (let t = 0; t < 40; t++) {
  const st = await page.getAttribute('[data-testid=claude-state]', 'data-state')
  if (st === 'idle' || st === 'exited') break
  await new Promise((r) => setTimeout(r, 1000))
}
const text = await page.evaluate(() => { const b = window.claudeTerm?.buffer.active; if (!b) return ''; let s = ''; for (let i = 0; i < b.length; i++) s += b.getLine(i).translateToString(true) + '\n'; return s.replace(/\n{3,}/g, '\n\n') })
console.log('state:', await page.getAttribute('[data-testid=claude-state]', 'data-state'))
console.log(text)
await page.screenshot({ path: new URL('./shots/smoke-real.png', import.meta.url).pathname })
await browser.close()
