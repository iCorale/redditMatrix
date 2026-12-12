import { chromium, webkit } from 'playwright-core'

export function launchBrowser() {
  const engine = process.env.MATRIX_BROWSER || 'chrome'
  if (engine === 'chrome') return chromium.launch({ channel: 'chrome' })
  if (engine === 'chromium') return chromium.launch()
  if (engine === 'webkit') return webkit.launch()
  throw new Error('Unknown MATRIX_BROWSER ' + engine)
}
