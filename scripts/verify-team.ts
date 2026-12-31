// Drives teams in installed Chrome with four people: an owner who invites, a new person who makes an account from the
// emailed link, a creator with a team of their own, and someone with the wrong account. It covers roles, a transfer,
// removing, renaming, deleting, the team switcher (also on the rail and a phone), billing for a member, and the same over MCP.
// Usage: `npm run verify:team [-- <out-dir>]` starts its own `vite dev` on port 3193 (VERIFY_PORT) on a fresh state and the
// fake .dev.vars, with billing on. With an output dir it saves screenshots at 1280 and 390 px, and a video of each person.
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { chromium, type Browser, type Page, type Request } from 'playwright-core'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { codeSentTo, d1Rows, emailTo, expectEqual, failureShot, hydrated, ok, pickOption, r2Keys, section, shots, signInAgent, signUpAndOnboard, submitWhenTurnstileReady, until } from './verify-harness.ts'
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
/** The link in the newest invite email to `email` after `since`. */
const inviteLink = async (email: string, since: number) => /http\S+\/invite\?token=[\w-]+/.exec(await emailTo(() => log, email, 'Join ', since))![0]
const go = async (page: Page, path: string, ready = SWITCHER) => {
  current = page
  await page.goto(path.startsWith('http') ? path : BASE + path)
  await hydrated(page, ready)
}
const notice = (page: Page, words: string | RegExp) => page.locator('main [role=status]').getByText(words).waitFor()
const memberRow = (page: Page, name: string) => page.getByTestId('member-row').filter({ hasText: name })
const activeTeam = async (page: Page) => (await page.locator(SWITCHER).getAttribute('aria-label'))!.replace(/[\u2068\u2069]/g, '')
/** Waits for the switcher, which redraws a moment after a dialog closes. */
const showsTeam = (page: Page, name: string) => until(`${name} in the switcher`, async () => ((await activeTeam(page)) === `Team: ${name}. Switch team` ? true : null), 3000)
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

/** The team's plan, as Stripe holds it. The app may change its first item's quantity. */
const PRICE = 'price_verify_call_plan'
const plan = {
  id: 'sub_verify',
  customer: 'cus_verify',
  status: 'active',
  livemode: false,
  cancel_at_period_end: false,
  metadata: { kind: 'agent_call_plan', seats: 'members' },
  items: { data: [{ id: 'si_1', quantity: 1, price: { id: PRICE, currency: 'usd', unit_amount: 2000, recurring: { interval: 'month', interval_count: 1 } } }] },
}
let stripeStatus = 200
let lastWrite = new URLSearchParams()
const stripe = createServer(async (req, res) => {
  let body = ''
  for await (const chunk of req) body += chunk
  if (stripeStatus === 200 && body) lastWrite = new URLSearchParams(body)
  const quantity = new URLSearchParams(body).get('items[0][quantity]')
  if (stripeStatus === 200 && quantity) plan.items.data[0].quantity = Number(quantity)
  res.writeHead(stripeStatus, { 'content-type': 'application/json' }).end(JSON.stringify(plan))
})
await new Promise<void>((resolve) => stripe.listen(0, resolve))

installFakeDevVarsForVerify(BASE, { STRIPE_SECRET_KEY: 'sk_test_verify', STRIPE_CALL_PLAN_PRICE_ID: PRICE })
const server = spawn('npx', ['vite', 'dev', '--config', 'scripts/vite-fake-stripe.config.ts', '--port', new URL(BASE).port, '--strictPort'], {
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
  env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1', BILLING_ENABLED: 'true', FAKE_STRIPE_URL: `http://localhost:${(stripe.address() as AddressInfo).port}` } as unknown as NodeJS.ProcessEnv,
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
  await nora.waitForURL(`${BASE}/accounts`)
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
  await go(carl, '/accounts')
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
  await go(otherTab, '/accounts')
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

  section('A paid plan has a seat for each member')
  await nora.getByRole('button', { name: 'Invite people' }).click()
  await nora.getByLabel('Email addresses').fill('maya@example.com')
  expectEqual('a free team sees no bill when it invites', await nora.getByTestId('invite-bill').count(), 0)
  await shots(nora, 'invite-free')
  await nora.keyboard.press('Escape')
  const paidTeam = String(d1Rows(`select id from brand where name = '${TEAM}'`)[0].id)
  const seats = () => `${plan.items.data[0].quantity}:${d1Rows(`select quantity from agent_call_subscription`)[0].quantity}`
  const cronRuns = () => fetch(`${BASE}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent('*/5 * * * *')}`)
  d1Rows(`insert into agent_call_subscription (stripe_subscription_id, brand_id, user_id, stripe_customer_id, status, quantity, billed_per_member, current_period_start, current_period_end, stripe_synced_at) select 'sub_verify', id, owner_user_id, 'cus_verify', 'active', 1, 1, ${Date.now() - 15 * 86_400_000}, ${Date.now() + 15 * 86_400_000}, 0 from brand where id = '${paidTeam}'`)
  await cronRuns()
  await until('the cron finds a plan one seat short', () => seats() === '2:2' || null)
  await go(nora, '/team')
  await nora.getByRole('button', { name: 'Invite people' }).click()
  const bill = nora.getByTestId('invite-bill')
  const total = () => nora.getByTestId('invite-bill-total').innerText()
  await bill.getByText('Each new person').waitFor()
  expectEqual('with no address yet, the bill is what the team pays now', await total(), '$40/mo')
  await shots(nora, 'invite-bill-empty')
  await nora.getByLabel('Email addresses').fill('maya@example.com, leo@example')
  expectEqual('an address counts once it is whole', await total(), '$60/mo')
  await nora.getByLabel('Email addresses').fill('maya@example.com, leo@example.com')
  expectEqual('two people make it four seats', `${await total()} ${await bill.getByText('If everyone joins').count()}`, '$80/mo 1')
  await bill.getByText(/your card is charged about \$(10|9\.99) for the days until/).waitFor()
  await nora.getByRole('button', { name: 'Send 2 invites' }).waitFor()
  await shots(nora, 'invite-bill')
  await nora.getByLabel('Email addresses').fill(Array.from({ length: 20 }, (_, i) => `person${i}@example.com`).join(' '))
  await bill.getByText('15 more people').waitFor()
  await shots(nora, 'invite-bill-many')
  await nora.keyboard.press('Escape')
  const carlSeatMail = await invite(nora, carlEmail, 'Member')
  expectEqual('an invite that waits is not paid for', seats(), '2:2')
  stripeStatus = 500
  await go(carl, await inviteLink(carlEmail, carlSeatMail), 'main button')
  await carl.getByRole('button', { name: 'Join team' }).click()
  await carl.waitForURL(`${BASE}/accounts`)
  expectEqual('Carl joins while Stripe is down', `${d1Rows(`select 1 from brand_member where brand_id = '${paidTeam}'`).length} members, ${seats()}`, '3 members, 2:2')
  await hydrated(carl, SWITCHER)
  await switchTo(carl, 'Carl Creator Studio')
  stripeStatus = 200
  await cronRuns()
  await until('the cron adds the seat once Stripe answers', () => seats() === '3:3' || null)
  expectEqual('and charges for the rest of the period at once', lastWrite.get('proration_behavior'), 'always_invoice')
  await go(nora, '/billing')
  expectEqual('/billing shows the seats', await nora.getByTestId('call-plan-seats').innerText(), '3 seats')
  await nora.getByText('Unlimited MCP calls', { exact: true }).waitFor()
  await shots(nora, 'billing-seats')
  await go(nora, '/team')
  await memberRow(nora, 'Carl Creator').getByRole('button', { name: /More for/ }).click()
  await nora.getByRole('menuitem', { name: 'Remove from team' }).click()
  await nora.getByRole('dialog').getByText(/The paid seat goes too/).waitFor()
  await shots(nora, 'remove-paid-seat')
  await nora.getByRole('dialog').getByRole('button', { name: 'Remove from team' }).click()
  await notice(nora, /was removed/)
  await until('removing Carl takes the seat back at once', () => seats() === '2:2' || null)
  expectEqual('and leaves the unused days as credit on the next bill', lastWrite.get('proration_behavior'), null)
  d1Rows(`delete from agent_call_subscription`)
  await go(nora, '/billing')
  await nora.getByRole('button', { name: 'Subscribe for 2 people · $40/mo' }).waitFor()
  await shots(nora, 'billing-subscribe')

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
  await go(carl, '/accounts')
  expectEqual('the web app keeps its own team', await activeTeam(carl), 'Team: Carl Creator Studio. Switch team')

  section('An owner renames the team')
  const renamer = (current = await person(browser, 'rename'))
  await renamer.context().addCookies(await nora.context().cookies())
  await go(renamer, '/accounts')
  await renamer.locator(SWITCHER).click()
  await shots(renamer, 'rename-menu')
  let sent: Request | undefined
  renamer.on('request', (r) => {
    if (r.method() === 'POST' && r.postData()?.includes('North Studio')) sent = r
  })
  await renamer.getByRole('menuitem', { name: 'Rename team' }).click()
  const field = renamer.getByLabel('Team name')
  const save = renamer.getByRole('dialog').getByRole('button', { name: 'Save' })
  expectEqual('the form starts with the name, ready to type', [await field.inputValue(), await field.evaluate((el) => el === document.activeElement)].join(), `${TEAM},true`)
  await shots(renamer, 'rename-dialog')
  await field.fill('   ')
  expectEqual('an empty name can’t be saved', await save.isDisabled(), true)
  await field.fill('x'.repeat(81))
  expectEqual('the field stops at 80 characters', (await field.inputValue()).length, 80)
  d1Rows(`insert into brand (id, owner_user_id, name) select 'second', owner_user_id, 'Second Studio' from brand where name = '${TEAM}'`)
  await field.fill('second studio')
  await save.click()
  await renamer.getByRole('alert').getByText(/already in use/).waitFor()
  await shots(renamer, 'rename-taken')
  await field.fill('  North Studio  ')
  await save.click()
  await renamer.getByRole('dialog').waitFor({ state: 'detached' })
  await showsTeam(renamer, 'North Studio')
  await renamer.locator('main').getByText('North Studio').waitFor()
  ok('the switcher and the open page have the new name without a reload')
  await shots(renamer, 'rename-saved')
  await renamer.reload()
  await hydrated(renamer, SWITCHER)
  expectEqual('it is still there after a reload', await activeTeam(renamer), 'Team: North Studio. Switch team')

  section('Who can’t rename it')
  const nameOf = (id: string) => String(d1Rows(`select name from brand where id = '${id}'`)[0].name)
  const teamId = joined.brandId as string
  /** The request the owner's page sent, from someone else's browser. */
  const replay = async (page: Page, swap: (body: string) => string, request = sent!) => {
    const { 'content-type': type, 'x-tsr-serverfn': fn, accept } = request.headers()
    return page.evaluate(
      async ([url, headers, body]) => {
        const res = await fetch(url, { method: 'POST', headers, body })
        return `${res.status} ${await res.text()}`
      },
      [request.url(), { 'content-type': type, 'x-tsr-serverfn': fn, accept }, swap(request.postData()!)] as const,
    )
  }
  const hijack = (body: string) => body.replace(/ *North Studio */, 'Hijacked')
  await go(olive, '/team')
  await olive.locator(SWITCHER).click()
  await olive.getByRole('menuitemradio', { name: /North Studio/ }).waitFor()
  expectEqual('a member has no Rename team', await olive.getByRole('menuitem', { name: 'Rename team' }).count(), 0)
  await shots(olive, 'rename-as-member')
  await olive.keyboard.press('Escape')
  const asMember = await replay(olive, hijack)
  console.log(`    member's direct request: ${asMember}`)
  expectEqual('the server refuses a member’s direct request', [asMember.includes('forbidden'), nameOf(teamId)].join(), 'true,North Studio')
  const crossBrand = await replay(renamer, (body) => hijack(body).replace(teamId, ownBrand))
  console.log(`    owner's direct request for another brand: ${crossBrand}`)
  expectEqual('and an owner’s for a brand they aren’t in', [crossBrand.includes('not_found'), nameOf(ownBrand)].join(), 'true,Carl Creator Studio')
  const blank = await replay(renamer, (body) => body.replace(/ *North Studio */, '   '))
  console.log(`    a blank name: ${blank.slice(0, 300)}`)
  expectEqual('and a blank name', [blank.includes('"k":["error"]'), nameOf(teamId)].join(), 'true,North Studio')
  await go(nora, newLink, 'main a, main button')
  ok('an invite link from before the rename still opens')

  section('Renaming over MCP')
  const refused = await carlAgent('rename_brand', { brandId: teamId, name: 'Hijacked' }).then(() => 'renamed', (e: Error) => e.message)
  console.log(`    ${refused}`)
  expectEqual('rename_brand refuses a member', /forbidden/.test(refused), true)
  const renamed = await agent('rename_brand', { brandId: teamId, name: '  South Studio ' })
  console.log(`    rename_brand: ${JSON.stringify(renamed)}`)
  const after = (await agent('list_brands')).brands as { id: string; name: string; role: string }[]
  console.log(`    list_brands: ${JSON.stringify(after.map(({ id, name, role }) => ({ id, name, role })))}`)
  expectEqual('list_brands has the new name', after.find((b) => b.id === teamId)?.name, 'South Studio')
  await renamer.setViewportSize({ width: 390, height: 844 })
  await go(renamer, '/team')
  expectEqual('and so does the web app', await activeTeam(renamer), 'Team: South Studio. Switch team')
  await renamer.locator(SWITCHER).click()
  await renamer.getByRole('menuitem', { name: 'Rename team' }).click()
  await field.fill('West Studio')
  await save.click()
  await renamer.getByRole('dialog').waitFor({ state: 'detached' })
  await showsTeam(renamer, 'West Studio')
  ok('it works on a phone')
  expectEqual('and nothing scrolls sideways', await sideways(renamer), false)
  await shots(renamer, 'rename-phone-saved')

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
  await nora.keyboard.press('Escape')
  await nora.context().addCookies([{ name: 'glendy_locale', value: 'en', url: BASE }])

  // Nora owns West Studio and has no other team. Carl is an admin of it with his own team too, and Olive a member.
  section('Before the delete: files, a scheduled post and a paid plan')
  const teamName = nameOf(teamId)
  const exists = (id: string) => d1Rows(`select id from brand where id = '${id}'`).length === 1
  d1Rows(`update brand_member set role = 'admin' where brand_id = '${teamId}' and user_id = (select user_id from profile where display_name = 'Carl Creator')`)
  const png = await nora.screenshot()
  const { uploads: [slot] } = (await agent('request_media_upload', { brandId: teamId, files: [{ fileName: 'shot.png', contentType: 'image/png', size: png.length }] })) as { uploads: { uploadUrl: string; headers: Record<string, string>; uploadToken: string }[] }
  expectEqual('an upload arrives', (await fetch(slot.uploadUrl, { method: 'PUT', headers: slot.headers, body: new Uint8Array(png) })).ok, true)
  await agent('finalize_media_upload', { uploadTokens: [slot.uploadToken] })
  const teamFiles = () => r2Keys(`brands/${teamId}/`)
  console.log(`    files of ${teamName}: ${teamFiles().length}`)
  expectEqual('the team has files in R2', teamFiles().length > 0, true)
  d1Rows(`insert into social_account (id, platform, platform_account_id, handle) values ('verify-acct', 'tiktok', 'verify-acct', 'verify')`)
  const otherFiles = r2Keys(`brands/${ownBrand}/`).length
  /** A post that is due, on an account that both teams use. */
  const duePost = (id: string, brandId: string) => {
    d1Rows(`insert into publish_post (id, brand_id, source, caption, created_by_user_id, scheduled_at) select '${id}', '${brandId}', (select code from post_source limit 1), 'Due', owner_user_id, 1 from brand where id = '${brandId}'`)
    d1Rows(`insert into publish_job (id, post_id, brand_id, created_by_user_id, social_account_id, platform, caption, settings, status) select '${id}', '${id}', '${brandId}', owner_user_id, 'verify-acct', 'tiktok', 'Due', '{}', 'scheduled' from brand where id = '${brandId}'`)
  }
  duePost('due-deleted', teamId)
  duePost('due-kept', ownBrand)
  d1Rows(`insert into agent_call_subscription (stripe_subscription_id, brand_id, user_id, stripe_customer_id, status, quantity, current_period_start, current_period_end, stripe_synced_at) select 'sub_verify', id, owner_user_id, 'cus_verify', 'active', 1, ${Date.now() - 86_400_000}, ${Date.now() + 86_400_000}, ${Date.now()} from brand where id = '${teamId}'`)

  section('An owner with a paid plan can’t delete the team')
  const deleter = (current = await person(browser, 'delete-owner'))
  await deleter.context().addCookies(await nora.context().cookies())
  let deleteSent: Request | undefined
  deleter.on('request', (request) => {
    if (request.method() === 'POST' && request.postData()?.includes('confirmName')) deleteSent = request
  })
  const openDelete = async () => {
    await deleter.locator(SWITCHER).click()
    await deleter.getByRole('menuitem', { name: 'Delete team' }).click()
  }
  const confirm = deleter.getByRole('dialog').getByRole('textbox')
  const deleteButton = deleter.getByRole('dialog').getByRole('button', { name: 'Delete team' })
  await go(deleter, '/accounts')
  await deleter.locator(SWITCHER).click()
  await shots(deleter, 'delete-menu')
  await deleter.keyboard.press('Escape')
  await openDelete()
  expectEqual('the button waits for the name, and the field has the focus', [await deleteButton.isDisabled(), await confirm.evaluate((el) => el === document.activeElement)].join(), 'true,true')
  await shots(deleter, 'delete-dialog')
  await confirm.pressSequentially(teamName.toLowerCase(), { delay: 40 })
  expectEqual('another spelling is not the name', await deleteButton.isDisabled(), true)
  await confirm.fill('')
  await confirm.pressSequentially(teamName, { delay: 40 })
  await deleteButton.click()
  await deleter.getByRole('alert').getByText(/Cancel it in billing first/).waitFor()
  expectEqual('the plan blocks it', exists(teamId), true)
  await shots(deleter, 'delete-blocked')
  await deleter.getByRole('dialog').getByRole('link', { name: 'Open billing' }).click()
  await deleter.waitForURL(`${BASE}/billing`)
  ok('the message leads to billing')
  await hydrated(deleter, SWITCHER)
  await shots(deleter, 'delete-billing')
  stripeStatus = 500
  await go(deleter, '/accounts')
  await openDelete()
  await confirm.fill(teamName)
  await deleteButton.click()
  await deleter.getByRole('alert').getByText(/couldn’t check this team’s plan/).waitFor()
  expectEqual('so does a Stripe that doesn’t answer', exists(teamId), true)
  await shots(deleter, 'delete-plan-unknown')
  stripeStatus = 200
  // Resumed in Stripe's portal, and its webhook isn't here yet.
  d1Rows(`update agent_call_subscription set cancel_at_period_end = 1 where stripe_subscription_id = 'sub_verify'`)
  await deleteButton.click()
  await deleter.getByRole('alert').getByText(/Cancel it in billing first/).waitFor()
  expectEqual('and a plan that was just resumed there', exists(teamId), true)

  section('Who can’t delete it')
  // With the plan set to end, only the role is in the way.
  plan.cancel_at_period_end = true
  const guest = (current = await person(browser, 'delete-member'))
  await guest.context().addCookies(await carl.context().cookies())
  await go(guest, '/accounts')
  await switchTo(guest, teamName)
  await guest.locator(SWITCHER).click()
  await guest.getByRole('menuitem', { name: 'Rename team' }).waitFor()
  expectEqual('an admin has Rename team and no Delete team', await guest.getByRole('menuitem', { name: 'Delete team' }).count(), 0)
  await shots(guest, 'delete-as-admin')
  await guest.keyboard.press('Escape')
  await go(olive, '/accounts')
  expectEqual('the member has the team open', await activeTeam(olive), `Team: ${teamName}. Switch team`)
  await olive.locator(SWITCHER).click()
  expectEqual('a member has no Delete team', await olive.getByRole('menuitem', { name: 'Delete team' }).count(), 0)
  await shots(olive, 'delete-as-member')
  await olive.keyboard.press('Escape')
  const same = (body: string) => body
  // The replays below are requests of this page too.
  const original = deleteSent
  for (const [who, page, swap, code] of [
    ['an admin', guest, same, 'forbidden'],
    ['a member', olive, same, 'forbidden'],
    ['an owner for a team they aren’t in', deleter, (body: string) => body.replace(teamId, ownBrand).replace(teamName, 'Carl Creator Studio'), 'not_found'],
    ['an owner with the wrong name', deleter, (body: string) => body.replace(teamName, 'Something else'), 'name_mismatch'],
  ] as const) {
    const answer = await replay(page, swap, original)
    console.log(`    direct request from ${who}: ${answer}`)
    expectEqual(`the server refuses ${who}`, [answer.includes(code), exists(teamId), exists(ownBrand)].join(), 'true,true,true')
  }
  expectEqual('MCP has no tool for it', await agent('delete_brand', { brandId: teamId }).then(() => 'answered', () => 'refused'), 'refused')

  section('An owner deletes the team')
  await go(guest, '/team')
  await go(deleter, '/accounts')
  await openDelete()
  await confirm.pressSequentially(teamName, { delay: 40 })
  await shots(deleter, 'delete-ready')
  const deletedAt = Date.now()
  await deleteButton.click()
  await deleter.waitForURL(`${BASE}/onboarding/brand`)
  expectEqual('the team is gone, with a plan set to end', exists(teamId), false)
  ok('an owner without another team lands on the step that makes one')
  await hydrated(deleter, 'input[name=brandName]')
  await shots(deleter, 'delete-last-team')
  for (const path of ['/accounts', '/team', '/billing', '/mcp']) {
    await deleter.goto(BASE + path)
    expectEqual(`${path} leads there too`, new URL(deleter.url()).pathname, '/onboarding/brand')
  }
  await hydrated(deleter, 'input[name=brandName]')
  await deleter.getByLabel('Brand name').fill('Nora Starts Over')
  await deleter.getByRole('button', { name: 'Continue' }).click()
  await deleter.waitForURL((url) => url.pathname !== '/onboarding/brand')
  await go(deleter, '/accounts')
  expectEqual('and the app opens with the new one', await activeTeam(deleter), 'Team: Nora Starts Over. Switch team')
  await shots(deleter, 'delete-new-team')

  section('Everyone else lands on their next team')
  await guest.bringToFront()
  await guest.waitForTimeout(700)
  await guest.reload()
  await hydrated(guest, SWITCHER)
  expectEqual('Carl’s open page shows his own team', await activeTeam(guest), 'Team: Carl Creator Studio. Switch team')
  await guest.locator(SWITCHER).click()
  expectEqual('and the switcher no longer has the deleted one', await guest.getByRole('menuitemradio', { name: new RegExp(teamName) }).count(), 0)
  await shots(guest, 'delete-member-next-team')
  await guest.waitForTimeout(700)
  await guest.keyboard.press('Escape')
  for (const [who, call] of [['Nora', agent], ['Carl', carlAgent]] as const) {
    const left = (await call('list_brands')).brands as { id: string; name: string; active: boolean }[]
    console.log(`    ${who}'s list_brands: ${JSON.stringify(left.map(({ name, active }) => ({ name, active })))}`)
    expectEqual(`${who}’s agent works in another brand`, [left.some((b) => b.id === teamId), left.filter((b) => b.active).length].join(), 'false,1')
  }

  section('What it leaves')
  const brandTables = d1Rows(`select m.name from sqlite_master m, pragma_table_info(m.name) c where m.type = 'table' and c.name = 'brand_id'`).map((row) => String(row.name))
  const left = brandTables.filter((table) => d1Rows(`select 1 from "${table}" where brand_id = '${teamId}' limit 1`).length)
  console.log(`    ${brandTables.length} tables have a brand_id. Rows of the deleted team: ${left.join(', ')}`)
  expectEqual('only the payment and usage records', left.filter((table) => !/^(agent_call_|wallet_|image_generation$)/.test(table)).join(), '')
  const cron = await fetch(`${BASE}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent('*/5 * * * *')}`)
  expectEqual('the publishing cron runs', cron.ok, true)
  const status = (id: string) => String(d1Rows(`select status from publish_job where id = '${id}'`)[0]?.status ?? 'gone')
  await until('the other team’s due post to start', () => (status('due-kept') === 'scheduled' ? null : true))
  expectEqual('it starts the other team’s due post, and has none of the deleted one', status('due-deleted'), 'gone')
  // A minute's wait, then the retries for the search index, which local dev doesn't have.
  await until('the deleted team’s files to go', () => (teamFiles().length ? null : true), 180_000)
  ok(`its files left R2 after ${Math.round((Date.now() - deletedAt) / 1000)} s`)
  expectEqual('another team’s files are untouched', r2Keys(`brands/${ownBrand}/`).length, otherFiles)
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
  stripe.close()
  restoreDevVarsAfterVerify()
}
