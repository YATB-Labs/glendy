// Drives teams in installed Chrome with four people: an owner who invites, a new person who makes an account from the
// emailed link, a creator with a team of their own, and someone with the wrong account. It covers roles, a transfer,
// removing, the team switcher (also on the rail and a phone), billing for a member, and the same over MCP.
// Usage: `npm run verify:team [-- <out-dir>]` starts its own `vite dev` on port 3193 (VERIFY_PORT) on a fresh state and the
// fake .dev.vars, with billing on. With an output dir it saves screenshots at 1280 and 390 px, and a video of each person.
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { chromium, type Browser, type Page } from 'playwright-core'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { codeSentTo, d1Rows, expectEqual, failureShot, hydrated, ok, pickOption, section, shots, signInAgent, signUpAndOnboard, submitWhenTurnstileReady, until } from './verify-harness.ts'
import { freshState } from './verify-state.ts'

const BASE = `http://localhost:${process.env.VERIFY_PORT ?? '3193'}`
if (process.argv[2]) {
  mkdirSync(process.argv[2], { recursive: true })
  process.env.VERIFY_SHOTS = process.argv[2]
}
if (await fetch(BASE).then(() => true, () => false)) throw new Error(`${BASE} already answers: pass a free VERIFY_PORT`)
process.env.VERIFY_STATE ??= freshState(Date.now())

const SWITCHER = 'aside button[aria-label^="Team:"]'
const TEAM = 'Olive Owner Studio'
const newcomer = `nora+${Date.now()}@example.com`

let log = ''
let current: Page | undefined
const errors: string[] = []

const OUT = process.argv[2]
const people = new Map<string, Page>()

async function person(browser: Browser, name: string) {
  const viewport = { width: 1280, height: 800 }
  const page = await (await browser.newContext({ viewport, locale: 'en-US', ...(OUT && { recordVideo: { dir: `${OUT}/raw`, size: viewport } }) })).newPage()
  people.set(name, page)
  page.setDefaultTimeout(15_000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && /hydrat|did not match/i.test(m.text()) && errors.push(m.text()))
  return page
}
const emailOf = (name: string) => String(d1Rows(`select email from user where name = '${name}' or id in (select user_id from profile where display_name = '${name}')`)[0].email)
/** The link in the newest invite email to `email` after `since`. The log names the file that holds the text. */
const inviteLink = (email: string, since: number) =>
  until(`invite to ${email}`, () => {
    const file = [...log.slice(since).matchAll(new RegExp(`To: ${email.replace(/[.+]/g, '\\$&')}\\s+Subject: Join [^\\n]*\\s+Text: (\\S+)`, 'g'))].at(-1)?.[1]
    return file ? (/http\S+\/invite\?token=[\w-]+/.exec(readFileSync(file, 'utf8'))?.[0] ?? null) : null
  })
const go = async (page: Page, path: string, ready = SWITCHER) => {
  current = page
  await page.goto(path.startsWith('http') ? path : BASE + path)
  await hydrated(page, ready)
}
const notice = (page: Page, words: string | RegExp) => page.locator('main [role=status]').getByText(words).waitFor()
const memberRow = (page: Page, name: string) => page.getByTestId('member-row').filter({ hasText: name })
const activeTeam = async (page: Page) => (await page.locator(SWITCHER).getAttribute('aria-label'))!.replace(/[\u2068\u2069]/g, '')
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth > innerWidth)

async function invite(page: Page, emails: string, role: string) {
  const since = log.length
  await page.getByRole('button', { name: 'Invite people' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Email addresses').fill(emails)
  await dialog.getByRole('radio', { name: new RegExp(`^${role}`) }).check()
  await shots(page, `invite-dialog-${role}`)
  await dialog.getByRole('button', { name: 'Send invite' }).click()
  await dialog.waitFor({ state: 'detached' })
  await notice(page, /Invite sent to/)
  return since
}

async function switchTo(page: Page, team: string) {
  await page.locator(SWITCHER).click()
  await Promise.all([page.waitForEvent('load'), page.getByRole('menuitemradio', { name: new RegExp(team) }).click()])
  await hydrated(page, SWITCHER)
}

installFakeDevVarsForVerify(BASE)
const server = spawn('npx', ['vite', 'dev', '--port', new URL(BASE).port, '--strictPort'], {
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
  env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1', BILLING_ENABLED: 'true' as never },
})
server.stdout.on('data', (d: Buffer) => (log += d.toString()))
server.stderr.on('data', (d: Buffer) => (log += d.toString()))
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  await until('the local Worker', () => fetch(`${BASE}/login`).then((r) => (r.ok ? true : null), () => null), 90_000)

  section('An owner invites people')
  const olive = (current = await person(browser, 'olive'))
  await signUpAndOnboard(olive, BASE, () => log, 'Olive Owner')
  const carl = (current = await person(browser, 'carl'))
  await signUpAndOnboard(carl, BASE, () => log, 'Carl Creator')
  const carlEmail = emailOf('Carl Creator')
  await go(olive, '/team')
  expectEqual('a new team has its maker as the owner', await olive.getByTestId('member-row').count(), 1)
  await memberRow(olive, 'Olive Owner').getByRole('button', { name: /More for/ }).click()
  expectEqual('the only owner can’t leave', await olive.getByRole('menuitem', { name: /Leave team/ }).isDisabled(), true)
  await olive.keyboard.press('Escape')
  const firstMail = await invite(olive, newcomer, 'Admin')
  const link = await inviteLink(newcomer, firstMail)
  const carlMail = await invite(olive, carlEmail.toUpperCase(), 'Member')
  const carlLink = await inviteLink(carlEmail, carlMail)
  await olive.getByRole('button', { name: /^Invites/ }).click()
  await olive.getByTestId('invite-row').nth(1).waitFor()
  expectEqual('both invites are pending', await olive.getByTestId('invite-row').count(), 2)
  await shots(olive, 'invites')
  const resent = log.length
  await olive.getByRole('button', { name: /Resend the invite to .*nora/ }).click()
  await notice(olive, /Invite sent again/)
  const newLink = await inviteLink(newcomer, resent)

  section('Someone new makes an account from the invite')
  const nora = (current = await person(browser, 'nora'))
  const response = await nora.goto(newLink)
  const headers = response!.headers()
  expectEqual('the invite page is private', [headers['x-frame-options'], headers['referrer-policy'], headers['cache-control']].join(' | '), 'DENY | no-referrer | no-store')
  await hydrated(nora, 'main button')
  await nora.getByRole('heading', { name: new RegExp(TEAM) }).waitFor()
  await shots(nora, 'invite-signed-out')
  const code = log.length
  await submitWhenTurnstileReady(nora, 'Email me a code')
  await nora.getByLabel('Code').fill(await codeSentTo(() => log, newcomer, code))
  await nora.getByRole('button', { name: 'Continue' }).click()
  await nora.getByLabel('Your name').fill('Nora New')
  await shots(nora, 'invite-name')
  await nora.getByRole('button', { name: 'Join team' }).click()
  await nora.waitForURL(`${BASE}/posts`)
  await hydrated(nora, SWITCHER)
  expectEqual('they land in the team, with no onboarding', await activeTeam(nora), `Team: ${TEAM}. Switch team`)
  await go(nora, link, 'main a, main button')
  await nora.getByRole('heading', { name: 'This invite no longer works' }).waitFor()
  ok('the link from before the resend no longer works')
  await go(nora, newLink, 'main a, main button')
  await nora.getByRole('heading', { name: 'This invite was already used' }).waitFor()
  await shots(nora, 'invite-used')

  section('Someone with a team of their own joins')
  await go(nora, carlLink, 'main button')
  await nora.getByRole('heading', { name: 'This invite is for another email' }).waitFor()
  expectEqual('another account sees only a hint of the address', (await nora.locator('main').innerText()).includes(carlEmail), false)
  await shots(nora, 'invite-wrong-account')
  await go(carl, '/posts')
  await carl.locator(SWITCHER).click()
  await carl.getByText('Invites for you').waitFor()
  await shots(carl, 'switcher-invite')
  await carl.getByRole('menuitem', { name: 'Join' }).click()
  await until('Carl in the team', async () => ((await activeTeam(carl).catch(() => '')).includes(TEAM) ? true : null))
  ok('joining from the switcher opens the new team')
  await hydrated(carl, SWITCHER)
  await switchTo(carl, 'Carl Creator Studio')
  expectEqual('and they can go back to their own', await activeTeam(carl), 'Team: Carl Creator Studio. Switch team')
  await carl.getByRole('button', { name: 'Collapse sidebar' }).click()
  await carl.locator(SWITCHER).click()
  await carl.getByRole('menuitemradio', { name: new RegExp(TEAM) }).waitFor()
  await shots(carl, 'switcher-rail')
  await carl.keyboard.press('ArrowDown')
  await carl.keyboard.press('Escape')
  expectEqual('Escape closes the menu and gives the focus back', await carl.locator(SWITCHER).evaluate((el) => el === document.activeElement), true)
  await carl.getByRole('button', { name: 'Expand sidebar' }).click()

  section('A member sees the team, and not its billing')
  const otherTab = await carl.context().newPage()
  await go(otherTab, '/posts')
  await switchTo(carl, TEAM)
  await switchTo(otherTab, TEAM)
  expectEqual('a tab still on the old team switches too', await activeTeam(otherTab), `Team: ${TEAM}. Switch team`)
  await otherTab.close()
  await go(carl, '/team')
  expectEqual('no invite button, tabs or roles to change', await carl.locator('main').locator('button:has-text("Invite"), [role=combobox]').count(), 0)
  await shots(carl, 'members-as-member')
  expectEqual('no Billing in the sidebar', await carl.locator('aside nav').getByRole('link', { name: 'Billing' }).count(), 0)
  await go(carl, '/billing')
  await carl.getByRole('heading', { name: 'Owners and admins manage billing' }).waitFor()
  await carl.getByText(/ask .*Olive Owner.* or .*Nora New/).waitFor()
  await shots(carl, 'billing-as-member')
  const ownBrand = String(d1Rows(`select id from brand where name = 'Carl Creator Studio'`)[0].id)
  await go(carl, `/billing?brand=${ownBrand}`)
  expectEqual('a link to another team’s billing opens that team', await activeTeam(carl), 'Team: Carl Creator Studio. Switch team')
  await carl.getByTestId('free-tier-usage').waitFor()

  section('An admin manages members, and not owners')
  await go(nora, '/team')
  expectEqual('an admin can’t change the owner', await memberRow(nora, 'Olive Owner').getByRole('combobox').count(), 0)
  await memberRow(nora, 'Carl Creator').getByRole('combobox').click()
  expectEqual('and can’t make one', await nora.getByRole('option').count(), 2)
  await shots(nora, 'members-as-admin')
  await nora.keyboard.press('Escape')
  await go(nora, '/billing')
  await nora.getByTestId('free-tier-usage').waitFor()
  ok('an admin opens billing')

  section('The owner transfers the team')
  await go(olive, '/team')
  await shots(olive, 'members-as-owner')
  await pickOption(memberRow(olive, 'Nora New'), 'Role of', 'Owner')
  const dialog = olive.getByRole('dialog')
  await dialog.getByRole('radio', { name: 'Become a member' }).check()
  await shots(olive, 'transfer')
  await dialog.getByRole('button', { name: 'Make owner' }).click()
  await notice(olive, /is now an owner/)
  // The notice can show a moment before the list redraws.
  await until('Olive as a member', async () => (await memberRow(olive, 'Olive Owner').locator('td').nth(1).innerText()) === 'Member' || null)
  ok('Nora owns it and Olive is a member')
  expectEqual('and Olive no longer manages it', await olive.getByRole('button', { name: 'Invite people' }).count(), 0)
  await go(nora, '/team')
  await memberRow(nora, 'Carl Creator').getByRole('button', { name: /More for/ }).click()
  await nora.getByRole('menuitem', { name: 'Remove from team' }).click()
  await shots(nora, 'remove')
  await nora.getByRole('dialog').getByRole('button', { name: 'Remove from team' }).click()
  await notice(nora, /was removed/)
  await carl.reload()
  await hydrated(carl, SWITCHER)
  await carl.locator(SWITCHER).click()
  expectEqual('someone removed has only their own team', await carl.getByRole('menuitemradio').count(), 1)
  await carl.keyboard.press('Escape')

  section('The same over MCP')
  const agent = await signInAgent(nora, BASE)
  const team = await agent('list_members')
  expectEqual('list_members has the owner and the member', (team.members as { role: string }[]).map((m) => m.role).sort().join(), 'member,owner')
  const agentMail = log.length
  const asked = await agent('invite_member', { emails: [carlEmail], role: 'member' })
  const { inviteId } = (asked.results as { inviteId: string }[])[0]
  await inviteLink(carlEmail, agentMail)
  const carlAgent = await signInAgent(carl, BASE, 'carl-agent')
  expectEqual('list_my_invites has it', ((await carlAgent('list_my_invites')).invites as { inviteId: string }[]).map((i) => i.inviteId).join(), inviteId)
  const joined = await carlAgent('accept_invite', { inviteId })
  await carlAgent('set_active_brand', { brandId: joined.brandId as string })
  const brands = (await carlAgent('list_brands')).brands as { name: string; role: string; active: boolean }[]
  expectEqual('list_brands says which is active', brands.filter((b) => b.active).map((b) => `${b.name} ${b.role}`).join(), `${TEAM} member`)
  expectEqual('get_billing refuses a member', await carlAgent('get_billing').then(() => 'answered', (e: Error) => /forbidden/.test(e.message)), true)
  await go(carl, '/posts')
  expectEqual('the web app keeps its own team', await activeTeam(carl), 'Team: Carl Creator Studio. Switch team')

  section('On a phone, and right to left')
  await nora.setViewportSize({ width: 390, height: 844 })
  for (const [lang, path] of [['en', '/team'], ['ar', '/team'], ['ar', newLink]]) {
    await nora.context().addCookies([{ name: 'glendy_locale', value: lang, url: BASE }])
    await go(nora, path, path === '/team' ? SWITCHER.replace('^="Team:"', '') : 'main a, main button')
    expectEqual(`${path.replace(/=.*/, '')} in ${lang} doesn’t scroll sideways`, await sideways(nora), false)
    await shots(nora, `phone-${lang}-${path === '/team' ? 'team' : 'invite'}`)
  }
  // Russian says what each role may do in the most words.
  await nora.context().addCookies([{ name: 'glendy_locale', value: 'ru', url: BASE }])
  await go(nora, '/team', '[data-testid=member-row]')
  await nora.locator('[data-testid=member-row] [role=combobox]').first().click()
  await nora.getByRole('listbox').waitFor()
  expectEqual('the roles in ru fit the phone', await sideways(nora), false)
  await shots(nora, 'phone-ru-roles')
  expectEqual('no page or hydration error', errors.join('\n'), '')
  console.log('\nAll team checks passed')
} catch (error) {
  await failureShot(current)
  console.error(error)
  console.error(log.slice(-3000))
  process.exitCode = 1
} finally {
  for (const [name, page] of people) {
    await page.context().close()
    await page.video()?.saveAs(`${OUT}/${name}.webm`)
  }
  await browser.close()
  try {
    if (server.pid) process.kill(-server.pid, 'SIGTERM')
  } catch {
    // Already gone.
  }
  restoreDevVarsAfterVerify()
}
