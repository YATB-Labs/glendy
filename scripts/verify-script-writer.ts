import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core'
import { checksPassed, d1Rows, expectEqual, hydrated, ok, until } from './verify-harness.ts'

const devVars = parseEnv(readFileSync('.dev.vars', 'utf8')) as Record<string, string | undefined>
const authUrl = devVars.BETTER_AUTH_URL?.trim()
if (!authUrl) throw new Error('BETTER_AUTH_URL missing from .dev.vars')
const BASE = new URL(authUrl).origin
const PORT = new URL(authUrl).port || '80'
const run = Date.now()
const MEDIA = process.env.VERIFY_MEDIA ?? join(tmpdir(), 'glendy-verify', `script-writer-${run}`)
const user = { email: `scripts+${run}@example.com`, password: 'verify-password-123', name: 'Script Person' }

rmSync(MEDIA, { recursive: true, force: true })
mkdirSync(MEDIA, { recursive: true })

let serverLog = ''
const config = process.env.VERIFY_VITE_CONFIG ? ['--config', process.env.VERIFY_VITE_CONFIG] : []
const server = spawn('npx', ['vite', 'dev', '--port', PORT, '--strictPort', ...config], { stdio: ['ignore', 'pipe', 'pipe'], detached: true })
server.stdout.on('data', (d: Buffer) => (serverLog += d.toString()))
server.stderr.on('data', (d: Buffer) => (serverLog += d.toString()))

let shotCount = 0
async function shot(page: Page, name: string, fullPage = true) {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  // Past the 150ms open transitions of menus and popovers.
  await page.waitForTimeout(250)
  await page.screenshot({ path: join(MEDIA, `${String(++shotCount).padStart(2, '0')}-${name}.png`), fullPage })
}

const sql = (value: string) => `'${value.replaceAll("'", "''")}'`
const UUID = '[0-9a-f-]{36}'

function codeSentTo(email: string, since: number) {
  const pattern = new RegExp(`To: ${email.replace(/[.+]/g, '\\$&')}\\s+Subject: Your sign-in code: (\\d{6})`, 'g')
  return until(`sign-in code to ${email}`, () => [...serverLog.slice(since).matchAll(pattern)].at(-1)?.[1] ?? null)
}

const workspacesOf = (email: string) =>
  d1Rows(
    `select w.id, w.name, w.name_source as nameSource from script_workspace w join brand b on b.id = w.brand_id join user u on u.id = b.owner_user_id where u.email = ${sql(email)} order by w.created_at`,
  ) as { id: string; name: string | null; nameSource: string }[]

const chatsOf = (workspaceId: string) =>
  d1Rows(`select id, title, title_source as titleSource from script_chat where workspace_id = ${sql(workspaceId)} order by created_at, id`) as {
    id: string
    title: string | null
    titleSource: string
  }[]

const count = (table: string, where: string) => Number(d1Rows(`select count(*) as n from ${table} where ${where}`)[0].n)

async function signUp(page: Page) {
  await page.goto(`${BASE}/signup`)
  await page.getByLabel('Email').fill(user.email)
  await page.getByLabel('Password').fill(user.password)
  const since = serverLog.length
  const submit = page.getByRole('button', { name: 'Create account', exact: true })
  await until('Turnstile token', async () => ((await submit.isEnabled()) ? true : null))
  await submit.click()
  await page.getByText('Check your email').waitFor()
  await page.getByLabel('Code').fill(await codeSentTo(user.email, since))
  await page.getByRole('button', { name: 'Create account' }).click()
  await page.waitForURL(`${BASE}/onboarding/you`)
  await hydrated(page, 'input[name=displayName]')
  await page.getByLabel('Your name').fill(user.name)
  await page.getByRole('radio', { name: /Myself/ }).check()
  await page.getByLabel('How did you hear about Glendy?').selectOption('friend')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.waitForURL(`${BASE}/onboarding/brand`)
  await hydrated(page, 'input[name=brandName]')
  await page.getByLabel('Brand name').fill(`${user.name} Studio`)
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.waitForURL(`${BASE}/onboarding/connect`)
  d1Rows(`update profile set onboarding_completed_at = ${Date.now()} where user_id = (select id from user where email = ${sql(user.email)})`)
  ok(`signed up ${user.email} and finished onboarding`)
}

/** Runs a journey in a recorded context and keeps the video as `<name>.webm`, plus an mp4 and a GIF for the PR. */
async function recorded(browser: Browser, name: string, options: Parameters<Browser['newContext']>[0], journey: (page: Page, context: BrowserContext) => Promise<void>) {
  const dir = join(MEDIA, `video-${name}`)
  const context = await browser.newContext({ ...options, recordVideo: { dir, size: options?.viewport ?? undefined } })
  const page = await context.newPage()
  let state: Awaited<ReturnType<BrowserContext['storageState']>> | undefined
  try {
    await journey(page, context)
    state = await context.storageState()
  } finally {
    const video = page.video()
    await context.close()
    if (video) renameSync(await video.path(), join(MEDIA, `${name}.webm`))
    rmSync(dir, { recursive: true, force: true })
  }
  const webm = join(MEDIA, `${name}.webm`)
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', webm, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', join(MEDIA, `${name}.mp4`)])
  const scale = options?.viewport && options.viewport.width < 600 ? 390 : 960
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', webm, '-vf', `fps=8,scale=${scale}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=bayer`, join(MEDIA, `${name}.gif`)])
  return state
}

const switcher = (page: Page) => page.locator('button[aria-haspopup="listbox"]')
const separator = (page: Page) => page.getByRole('separator', { name: 'Resize posts panel' })
const valueNow = async (page: Page) => Number(await separator(page).getAttribute('aria-valuenow'))
const panelWidth = (page: Page) => page.locator('#posts-panel').evaluate((el) => Math.round(el.getBoundingClientRect().width))
const savedWidth = async (context: BrowserContext) => (await context.cookies(BASE)).find((c) => c.name === 'glendy-posts-width')

const shows = (page: Page, chat: string) => until(`the switcher to show ${chat}`, async () => ((await switcher(page).innerText()) === chat ? true : null))

async function rename(page: Page, label: string, text: string) {
  const field = page.getByLabel(label, { exact: true })
  await field.fill(text)
  await field.press('Enter')
}

async function newChat(page: Page, expectedName: string) {
  const before = page.url()
  await page.getByRole('button', { name: 'New chat' }).click()
  await until('the new chat in the URL', () => (page.url() !== before && new URL(page.url()).searchParams.get('chat') ? true : null))
  await shows(page, expectedName)
  return new URL(page.url()).searchParams.get('chat')!
}

async function desktop(browser: Browser) {
  return recorded(browser, 'desktop', { viewport: { width: 1280, height: 860 } }, async (page, context) => {
    await signUp(page)

    console.log('\nSidebar and list')
    await page.goto(`${BASE}/analytics`)
    const nav = await page.getByRole('navigation', { name: 'App' }).getByRole('link').allInnerTexts()
    expectEqual('the sidebar lists Script Writer right after Analytics', nav.join(' | '), 'Analytics | Script Writer | Carousels | Publish | Carousel Styles')
    await shot(page, 'sidebar-after', false)
    await page.getByRole('link', { name: 'Script Writer', exact: true }).click()
    await page.waitForURL(`${BASE}/script-writer`)
    expectEqual('the sidebar marks Script Writer as the current page', await page.getByRole('link', { name: 'Script Writer', exact: true }).getAttribute('aria-current'), 'page')
    await page.getByRole('heading', { name: 'Your next script starts here' }).waitFor()
    expectEqual('D1 has no workspaces for the new brand', workspacesOf(user.email).length, 0)
    await shot(page, 'list-empty')

    console.log('\nCreate and rename a workspace')
    await hydrated(page, 'main button')
    await page.getByRole('button', { name: 'New workspace' }).click()
    await page.waitForURL(new RegExp(`/script-writer/${UUID}$`))
    const workspaceId = new URL(page.url()).pathname.split('/').at(-1)!
    expectEqual('New workspace makes one unnamed workspace and opens it', JSON.stringify(workspacesOf(user.email)), JSON.stringify([{ id: workspaceId, name: null, nameSource: 'default' }]))
    await hydrated(page, '[aria-label="Workspace name"]')
    expectEqual('the unnamed workspace shows its placeholder', await page.getByLabel('Workspace name').getAttribute('placeholder'), 'Untitled workspace')
    expectEqual('the link field is present but not wired yet', await page.getByPlaceholder('Paste a TikTok or Instagram link').isDisabled(), true)
    expectEqual('Upload is present but not wired yet', await page.getByRole('button', { name: 'Upload' }).isDisabled(), true)
    await page.getByText('No posts here yet').waitFor()
    await page.getByText('Ask for a script, hooks, or a remix of your posts.').waitFor()
    await page.getByText('No chats yet').waitFor()
    expectEqual('Send is shown but disabled until chat ships', await page.getByRole('button', { name: 'Send' }).getAttribute('aria-disabled'), 'true')
    await page.getByPlaceholder('Send a message.').fill('Write me a hook')
    await page.getByRole('button', { name: 'Send' }).click({ force: true })
    expectEqual('pressing Send saves nothing', count('script_chat', `workspace_id = ${sql(workspaceId)}`), 0)
    await page.getByPlaceholder('Send a message.').fill('')
    await shot(page, 'workspace-empty')

    const name = page.getByLabel('Workspace name')
    await name.fill('Monday hooks')
    await shot(page, 'rename-workspace-editing')
    await name.press('Enter')
    await until('the name in D1', () => (workspacesOf(user.email)[0].name === 'Monday hooks' ? true : null))
    expectEqual('Enter saves the name and marks it the creator’s', workspacesOf(user.email)[0].nameSource, 'user')
    await name.fill('Oops')
    await name.press('Escape')
    expectEqual('Escape puts the saved name back', await name.inputValue(), 'Monday hooks')
    expectEqual('Escape saves nothing', workspacesOf(user.email)[0].name, 'Monday hooks')
    await page.waitForFunction(() => document.title === 'Monday hooks')
    ok('the tab title follows the name')

    console.log('\nPosts panel width')
    expectEqual('the Posts panel starts at 336px', await panelWidth(page), 336)
    await separator(page).focus()
    await page.keyboard.press('ArrowRight')
    expectEqual('ArrowRight widens it by 16px', await valueNow(page), 352)
    await page.keyboard.press('Shift+ArrowRight')
    expectEqual('Shift+ArrowRight widens it by 64px', await valueNow(page), 416)
    await page.keyboard.press('End')
    // 1280 wide less the 240px sidebar, the 8px handle and the chat's 448px minimum.
    expectEqual('End stops where the chat keeps 448px', await valueNow(page), 584)
    expectEqual('the chat keeps its 448px', await page.getByRole('region', { name: 'Chat' }).evaluate((el) => Math.round(el.getBoundingClientRect().width) >= 448), true)
    await page.keyboard.press('Home')
    expectEqual('Home goes to the 280px minimum', await valueNow(page), 280)
    expectEqual('a key saves the width in the cookie', (await savedWidth(context))?.value, '280')
    const box = (await separator(page).boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + 300)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + 300, { steps: 6 })
    await page.mouse.move(box.x + box.width / 2 + 100, box.y + 300, { steps: 6 })
    await page.mouse.up()
    expectEqual('dragging 100px right widens the panel to 380px', await panelWidth(page), 380)
    const cookie = await savedWidth(context)
    expectEqual('the drag is saved for a year on Path=/ with SameSite=Lax', JSON.stringify([cookie?.value, cookie?.path, cookie?.sameSite, Math.round(((cookie?.expires ?? 0) * 1000 - Date.now()) / 86_400_000)]), JSON.stringify(['380', '/', 'Lax', 365]))
    const html = await (await context.request.get(page.url())).text()
    expectEqual('the server draws the next page at the saved width', html.includes('--posts-width:380px'), true)
    await page.reload()
    await hydrated(page, '[role=separator]')
    expectEqual('a reload keeps 380px', await panelWidth(page), 380)
    await separator(page).dblclick()
    expectEqual('a double click resets to 336px', await valueNow(page), 336)
    expectEqual('…and saves that', (await savedWidth(context))?.value, '336')
    await page.getByRole('button', { name: 'Hide posts' }).click()
    expectEqual('Hide posts collapses the panel to a rail', await page.locator('#posts-panel').isHidden(), true)
    expectEqual('focus moves to Show posts', await page.evaluate(() => document.activeElement?.id), 'show-posts')
    await shot(page, 'posts-collapsed')
    await page.getByRole('button', { name: 'Show posts' }).click()
    expectEqual('Show posts brings it back at its width', await panelWidth(page), 336)
    expectEqual('focus moves back to Hide posts', await page.evaluate(() => document.activeElement?.id), 'hide-posts')

    console.log('\nChats')
    const chat1 = await newChat(page, 'Chat 1')
    const chat2 = await newChat(page, 'Chat 2')
    expectEqual('D1 holds both chats, untitled', JSON.stringify(chatsOf(workspaceId)), JSON.stringify([
      { id: chat1, title: null, titleSource: 'default' },
      { id: chat2, title: null, titleSource: 'default' },
    ]))
    await switcher(page).click()
    const listed = async () => (await page.getByRole('option').locator('span:first-child').allInnerTexts()).join(' | ')
    expectEqual('the switcher lists chats by recent use', await listed(), 'Chat 2 | Chat 1')
    await shot(page, 'switcher-open')
    await page.getByRole('combobox', { name: 'Search chats' }).fill('1')
    expectEqual('search narrows the list', await listed(), 'Chat 1')
    await page.getByRole('combobox', { name: 'Search chats' }).press('Enter')
    await until('?chat= to point at Chat 1', () => (new URL(page.url()).searchParams.get('chat') === chat1 ? true : null))
    await shows(page, 'Chat 1')
    ok('Enter opens the chat')

    await page.getByRole('button', { name: 'Chat options' }).click()
    await page.getByRole('menuitem', { name: 'Rename' }).click()
    await page.getByLabel('Chat name').fill('Hook ideas')
    await shot(page, 'rename-chat-editing')
    await page.getByLabel('Chat name').press('Enter')
    await shows(page, 'Hook ideas')
    expectEqual('the title is saved and marked the creator’s', JSON.stringify(chatsOf(workspaceId)[0]), JSON.stringify({ id: chat1, title: 'Hook ideas', titleSource: 'user' }))

    await page.goto(`${BASE}/script-writer/${workspaceId}?chat=${chat2}`)
    await hydrated(page, 'button[aria-haspopup="listbox"]')
    expectEqual('?chat= opens that chat on load', await switcher(page).innerText(), 'Chat 2')
    await page.goto(`${BASE}/script-writer/${workspaceId}?chat=not-a-chat`)
    expectEqual('an unknown ?chat= opens the most recently used chat', await switcher(page).innerText(), 'Hook ideas')
    await page.goto(`${BASE}/script-writer/${workspaceId}?chat=`)
    expectEqual('an empty ?chat= does too', await switcher(page).innerText(), 'Hook ideas')

    d1Rows(`insert into script_message (id, chat_id, role, parts, sequence, model) values
      ('m1-${run}', ${sql(chat1)}, 'user', ${sql(JSON.stringify([{ type: 'text', text: 'Give me three hooks for a sourdough video.' }]))}, 0, null),
      ('m2-${run}', ${sql(chat1)}, 'assistant', ${sql(JSON.stringify([{ type: 'text', text: '1. Your starter is lying to you.\n2. I baked 40 loaves so you don’t have to.\n3. Stop feeding it at 9am.' }]))}, 1, 'fake')`)
    d1Rows(`insert into post (id, platform, platform_post_id, permalink, author_handle) values ('post-${run}', 'tiktok', '${run}', 'https://www.tiktok.com/@bread.lab/video/${run}', 'bread.lab');
      insert into script_source (id, origin, post_id, status) values ('src-${run}', 'link', 'post-${run}', 'breaking_down');
      insert into script_piece (id, workspace_id, source_id, added_by_user_id, position) values ('piece-${run}', ${sql(workspaceId)}, 'src-${run}', (select id from user where email = ${sql(user.email)}), 0)`)
    await page.goto(`${BASE}/script-writer/${workspaceId}?chat=${chat1}`)
    await page.getByText('Your starter is lying to you.', { exact: false }).waitFor()
    expectEqual('the transcript shows stored turns in order', (await page.locator('li[data-role]').evaluateAll((els) => els.map((el) => el.getAttribute('data-role')))).join(' '), 'user assistant')
    expectEqual('a post card shows its source’s status', await page.locator('li[data-piece] [data-status]').innerText(), 'Breaking it down…')
    await shot(page, 'workspace-with-chats')

    await page.getByRole('button', { name: 'Chat options' }).click()
    await page.getByRole('menuitem', { name: 'Delete' }).click()
    const dialog = page.getByRole('alertdialog')
    await dialog.getByRole('heading', { name: 'Delete “Hook ideas”?' }).waitFor()
    await shot(page, 'delete-chat-confirm', false)
    await dialog.getByRole('button', { name: 'Keep it' }).click()
    expectEqual('Keep it deletes nothing', chatsOf(workspaceId).length, 2)
    await page.getByRole('button', { name: 'Chat options' }).click()
    await page.getByRole('menuitem', { name: 'Delete' }).click()
    await dialog.getByRole('button', { name: 'Delete chat' }).click()
    await until('the URL to drop ?chat=', () => (new URL(page.url()).searchParams.has('chat') ? null : true))
    expectEqual('the chat and its messages are gone from D1', JSON.stringify([chatsOf(workspaceId).map((c) => c.id), count('script_message', `chat_id = ${sql(chat1)}`)]), JSON.stringify([[chat2], 0]))
    await shows(page, 'Chat 1')
    ok('the remaining chat opens')

    console.log('\nEdges')
    await page.goto(`${BASE}/script-writer/00000000-0000-4000-8000-000000000000`)
    await page.getByRole('heading', { name: 'This workspace isn’t here' }).waitFor()
    ok('an unknown workspace says it is not here')
    await shot(page, 'workspace-gone')

    await page.goto(`${BASE}/script-writer`)
    const card = page.getByRole('link', { name: /Monday hooks/ })
    expectEqual('the list shows the workspace with its counts', (await card.innerText()).replace(/\s+/g, ' ').replace(/ · edited .*/, ''), 'Monday hooks 1 post · 1 chat')
    await shot(page, 'list')

    console.log('\nDelete the workspace')
    await card.click()
    await hydrated(page, '[aria-label="Workspace options"]')
    await page.getByRole('button', { name: 'Workspace options' }).click()
    await page.getByRole('menuitem', { name: 'Delete workspace' }).click()
    await dialog.getByText('Its 1 post and 1 chat go with it.', { exact: false }).waitFor()
    await shot(page, 'delete-workspace-confirm', false)
    await dialog.getByRole('button', { name: 'Delete workspace' }).click()
    await page.waitForURL(`${BASE}/script-writer`)
    await page.getByRole('heading', { name: 'Your next script starts here' }).waitFor()
    expectEqual(
      'D1 drops the workspace, its post cards and chats, and keeps the shared source',
      JSON.stringify([workspacesOf(user.email).length, count('script_piece', `workspace_id = ${sql(workspaceId)}`), count('script_chat', `workspace_id = ${sql(workspaceId)}`), count('script_source', `id = 'src-${run}'`)]),
      JSON.stringify([0, 0, 0, 1]),
    )
    d1Rows(`delete from post where id = 'post-${run}'`)
  })
}

async function phone(browser: Browser, storageState: Awaited<ReturnType<BrowserContext['storageState']>>) {
  await recorded(browser, 'phone', { viewport: { width: 390, height: 844 }, storageState, isMobile: true, hasTouch: true }, async (page) => {
    console.log('\nPhone')
    await page.goto(`${BASE}/script-writer`)
    await hydrated(page, 'main button')
    await shot(page, 'phone-list-empty')
    await page.getByRole('button', { name: 'New workspace' }).click()
    await page.waitForURL(new RegExp(`/script-writer/${UUID}$`))
    const workspaceId = new URL(page.url()).pathname.split('/').at(-1)!
    await hydrated(page, '[aria-label="Workspace name"]')
    expectEqual('no resize handle on a phone', await separator(page).isVisible(), false)
    expectEqual('no sideways scroll at 390px', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await shot(page, 'phone-workspace-empty')
    await rename(page, 'Workspace name', 'Phone ideas')
    await until('the name in D1', () => (workspacesOf(user.email).find((w) => w.id === workspaceId)?.name === 'Phone ideas' ? true : null))
    ok('renaming on a phone saves')
    await newChat(page, 'Chat 1')
    await newChat(page, 'Chat 2')
    await switcher(page).click()
    expectEqual('the switcher fits the screen', await page.getByRole('listbox', { name: 'Chats' }).evaluate((el) => el.getBoundingClientRect().right <= innerWidth), true)
    await shot(page, 'phone-switcher-open', false)
    await page.getByRole('option', { name: /Chat 1/ }).click()
    await shows(page, 'Chat 1')
    await page.getByRole('button', { name: 'Chat options' }).click()
    await page.getByRole('menuitem', { name: 'Rename' }).click()
    await page.getByLabel('Chat name').fill('On the bus')
    await shot(page, 'phone-rename-chat', false)
    await page.getByLabel('Chat name').press('Enter')
    await shows(page, 'On the bus')
    ok('renaming a chat on a phone saves')
    await page.getByRole('button', { name: 'Hide posts' }).click()
    expectEqual('the Posts panel collapses on a phone', await page.locator('#posts-panel').isHidden(), true)
    await shot(page, 'phone-posts-collapsed', false)
    await page.getByRole('button', { name: 'Show posts' }).click()
    await page.getByRole('button', { name: 'Workspace options' }).click()
    await page.getByRole('menuitem', { name: 'Delete workspace' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete workspace' }).click()
    await page.waitForURL(`${BASE}/script-writer`)
    expectEqual('deleting on a phone leaves no workspaces', workspacesOf(user.email).length, 0)
  })
}

async function main() {
  await until('dev server', async () => (await fetch(BASE).catch(() => null))?.ok || null, 90_000)
  console.log(`dev server up on ${BASE}`)
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const storageState = await desktop(browser)
    if (!storageState) throw new Error('the desktop journey kept no session')
    await phone(browser, storageState)
  } finally {
    await browser.close()
  }
  const errors = serverLog.split('\n').filter((line) => /\b(Error|TypeError|Uncaught)\b/.test(line))
  expectEqual('the dev server logged no errors', errors.join('\n'), '')
  console.log(`\nverify-script-writer passed: ${checksPassed()} checks. Media in ${MEDIA}`)
}

try {
  await main()
} catch (error) {
  console.error('\nFAILED:', error instanceof Error ? error.message : error)
  console.error('\nLast server output:\n', serverLog.slice(-3000))
  process.exitCode = 1
} finally {
  if (server.pid) process.kill(-server.pid)
}
