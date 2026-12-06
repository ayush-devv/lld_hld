// Screenshots for the look test: light + dark full view, and a 100% detail of the data tier (same viewport as spike c).
import { chromium } from '../c-canvas/node_modules/playwright-core/index.mjs'
const BASE = process.env.URL || 'http://127.0.0.1:5338/'
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const errors = []
for (const theme of ['light', 'dark']) {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 })
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await page.goto(`${BASE}?theme=${theme}`)
  await page.waitForFunction(() => window.c2Ready, null, { timeout: 30000 })
  await page.waitForTimeout(1500) // fonts + images
  const n = await page.evaluate(() => window.excalidrawAPI.getSceneElements().length)
  await page.screenshot({ path: `shots/excalidraw-${theme}.png` })
  await page.evaluate(() => {
    const api = window.excalidrawAPI
    const data = api.getSceneElements().filter((e) => e.id === 'g:data')
    api.updateScene({ appState: { zoom: { value: 1 } } })
    api.scrollToContent(data, { fitToContent: false, animate: false })
  })
  await page.waitForTimeout(500)
  await page.screenshot({ path: `shots/excalidraw-${theme}-detail-100pct.png` })
  console.log(`${theme}: ${n} elements`)
  await page.close()
}
await browser.close()
console.log(errors.length ? `errors:\n ${errors.join('\n ')}` : 'no page errors')
