// Logs into the local run and saves the session for the capture scripts. Usage: node login.mjs <base> <email> <password> <state.json>
import { chromium } from 'playwright-core'
const [base, email, password, out] = process.argv.slice(2)
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage()
await page.goto(`${base}/login`)
await page.getByLabel('Email').fill(email)
await page.getByLabel('Password').fill(password)
await page.getByRole('button', { name: /log in|sign in|continue/i }).first().click()
await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30000 })
console.log('landed on', page.url())
await page.context().storageState({ path: out })
await browser.close()
