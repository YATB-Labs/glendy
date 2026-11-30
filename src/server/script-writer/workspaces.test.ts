import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { createWorkspace, deleteWorkspace, getWorkspaceView, listWorkspaces, renameWorkspace } = await import('./workspaces')
const { createChat, renameChat } = await import('./chats')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const W1 = uuid(1)

const view = async (chatId?: string) => {
  const got = await getWorkspaceView(dana, { workspaceId: W1, chatId })
  if (!got.ok) throw new Error(got.error)
  return got.view
}

beforeEach(async () => {
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name, created_at) VALUES ('b1', 'u1', 'Dana', 1), ('b2', 'u2', 'Eve', 1), ('b3', 'u1', 'Side project', 2);
  `)
  expect(await createWorkspace(dana, { id: W1 })).toEqual({ ok: true, workspaceId: W1, created: true })
})

describe('createWorkspace', () => {
  it('starts unnamed in the first brand, and is idempotent on the client id', async () => {
    expect(await createWorkspace(dana, { id: W1 })).toEqual({ ok: true, workspaceId: W1, created: false })
    expect(rows(`SELECT id, brand_id, created_by_user_id, name, name_source FROM script_workspace`)).toEqual([
      { id: W1, brand_id: 'b1', created_by_user_id: 'u1', name: null, name_source: 'default' },
    ])
  })

  it("refuses another user's brand, and an id another brand already used", async () => {
    expect(await createWorkspace(dana, { id: uuid(2), brandId: 'b2' })).toEqual({ ok: false, error: 'not_found' })
    expect(await createWorkspace(eve, { id: W1 })).toEqual({ ok: false, error: 'not_found' })
    expect(await createWorkspace(dana, { id: W1, brandId: 'b3' })).toEqual({ ok: false, error: 'not_found' })
    expect(rows(`SELECT count(*) AS n FROM script_workspace`)).toEqual([{ n: 1 }])
  })
})

describe('listWorkspaces', () => {
  it("lists the brand's workspaces by recent use, with their counts", async () => {
    await createWorkspace(dana, { id: uuid(2) })
    await createWorkspace(dana, { id: uuid(3), brandId: 'b3' })
    await createWorkspace(eve, { id: uuid(4) })
    harness.current.sqlite.exec(`UPDATE script_workspace SET updated_at = 1 WHERE id = '${uuid(2)}'`)
    await createChat(dana, { workspaceId: W1, id: uuid(10) })
    await createChat(dana, { workspaceId: W1, id: uuid(11) })
    const got = await listWorkspaces(dana, {})
    expect(got.ok && got.workspaces.map(({ id, name, pieceCount, chatCount }) => ({ id, name, pieceCount, chatCount }))).toEqual([
      { id: W1, name: null, pieceCount: 0, chatCount: 2 },
      { id: uuid(2), name: null, pieceCount: 0, chatCount: 0 },
    ])
    expect(await listWorkspaces(dana, { brandId: 'b3' })).toMatchObject({ ok: true, brandId: 'b3', workspaces: [{ id: uuid(3) }] })
    expect(await listWorkspaces(dana, { brandId: 'b2' })).toEqual({ ok: false, error: 'not_found' })
  })
})

describe('renameWorkspace', () => {
  it('trims, clears a blank name, and marks every rename as the creator’s', async () => {
    expect(await renameWorkspace(dana, { workspaceId: W1, name: '  Hook ideas ' })).toEqual({ ok: true, name: 'Hook ideas' })
    expect(rows(`SELECT name, name_source FROM script_workspace`)).toEqual([{ name: 'Hook ideas', name_source: 'user' }])
    expect(await renameWorkspace(dana, { workspaceId: W1, name: '\0Hooks\0' })).toEqual({ ok: true, name: 'Hooks' })
    expect(await renameWorkspace(dana, { workspaceId: W1, name: '   ' })).toEqual({ ok: true, name: null })
    expect(rows(`SELECT name, name_source FROM script_workspace`)).toEqual([{ name: null, name_source: 'user' }])
  })

  it('refuses a name over 80 characters and a workspace that is not the actor’s', async () => {
    expect(await renameWorkspace(dana, { workspaceId: W1, name: 'x'.repeat(81) })).toEqual({ ok: false, error: 'too_long' })
    expect(await renameWorkspace(eve, { workspaceId: W1, name: 'Mine now' })).toEqual({ ok: false, error: 'not_found' })
    expect(rows(`SELECT name, name_source FROM script_workspace`)).toEqual([{ name: null, name_source: 'default' }])
  })
})

describe('deleteWorkspace', () => {
  it("is idempotent, leaves another user's workspace alone, and keeps sources", async () => {
    harness.current.sqlite.exec(`
      INSERT INTO post (id, platform, platform_post_id, permalink) VALUES ('p1', 'tiktok', '1', 'https://t.co/1');
      INSERT INTO script_source (id, origin, post_id) VALUES ('s1', 'link', 'p1');
      INSERT INTO script_piece (id, workspace_id, source_id, added_by_user_id, position) VALUES ('k1', '${W1}', 's1', 'u1', 0);
    `)
    expect(await deleteWorkspace(eve, { workspaceId: W1 })).toEqual({ ok: true })
    expect(rows(`SELECT count(*) AS n FROM script_workspace`)).toEqual([{ n: 1 }])
    expect(await deleteWorkspace(dana, { workspaceId: W1 })).toEqual({ ok: true })
    expect(await deleteWorkspace(dana, { workspaceId: W1 })).toEqual({ ok: true })
    expect(rows(`SELECT (SELECT count(*) FROM script_workspace) AS w, (SELECT count(*) FROM script_piece) AS p, (SELECT count(*) FROM script_source) AS s`)).toEqual([
      { w: 0, p: 0, s: 1 },
    ])
  })
})

describe('getWorkspaceView', () => {
  it('shows an empty workspace with no chat open', async () => {
    expect(await view()).toEqual({ workspace: { id: W1, name: null }, pieces: [], chats: [], activeChatId: null, messages: [] })
    expect(await getWorkspaceView(eve, { workspaceId: W1 })).toEqual({ ok: false, error: 'not_found' })
  })

  it('lists post cards in order with their source status, a link with its post and an upload with its file', async () => {
    harness.current.sqlite.exec(`
      INSERT INTO post (id, platform, platform_post_id, permalink, author_handle) VALUES ('p1', 'tiktok', '1', 'https://t.co/1', 'dana');
      INSERT INTO media (id, brand_id, uploaded_by_user_id, kind, status, file_name, content_type, size_bytes) VALUES ('m1', 'b1', 'u1', 'video', 'ready', 'take-2.mp4', 'video/mp4', 1);
      INSERT INTO script_source (id, origin, post_id, status) VALUES ('s1', 'link', 'p1', 'ready');
      INSERT INTO script_source (id, origin, media_id, status, error_code) VALUES ('s2', 'upload', 'm1', 'failed', 'breakdown_failed');
      INSERT INTO script_piece (id, workspace_id, source_id, added_by_user_id, position) VALUES ('k2', '${W1}', 's2', 'u1', 1), ('k1', '${W1}', 's1', 'u1', 0);
    `)
    expect((await view()).pieces).toEqual([
      { id: 'k1', origin: 'link', status: 'ready', errorCode: null, post: { platform: 'tiktok', authorHandle: 'dana', permalink: 'https://t.co/1' }, upload: null },
      { id: 'k2', origin: 'upload', status: 'failed', errorCode: 'breakdown_failed', post: null, upload: { fileName: 'take-2.mp4' } },
    ])
  })

  it('numbers chats made in the same instant by the order they were made, newest first', async () => {
    for (const n of [12, 11, 10]) await createChat(dana, { workspaceId: W1, id: uuid(n) })
    harness.current.sqlite.exec(`UPDATE script_chat SET created_at = 1, updated_at = 1`)
    expect((await view()).chats.map(({ id, number }) => [id, number])).toEqual([
      [uuid(10), 3],
      [uuid(11), 2],
      [uuid(12), 1],
    ])
  })

  it('numbers chats by creation, lists them by recent use, and opens the asked-for chat or else the latest', async () => {
    for (const n of [10, 11, 12]) await createChat(dana, { workspaceId: W1, id: uuid(n) })
    harness.current.sqlite.exec(`
      UPDATE script_chat SET created_at = 1, updated_at = 5 WHERE id = '${uuid(10)}';
      UPDATE script_chat SET created_at = 2, updated_at = 9 WHERE id = '${uuid(11)}';
      UPDATE script_chat SET created_at = 3, updated_at = 7 WHERE id = '${uuid(12)}';
      INSERT INTO script_message (id, chat_id, role, parts, sequence) VALUES
        ('m2', '${uuid(10)}', 'assistant', '[{"type":"text","text":"**Hook:** wait for it"}]', 1),
        ('m1', '${uuid(10)}', 'user', '[{"type":"text","text":"Write me a hook"}]', 0);
    `)
    await renameChat(dana, { chatId: uuid(12), title: 'Hooks' })
    harness.current.sqlite.exec(`UPDATE script_chat SET updated_at = 7 WHERE id = '${uuid(12)}'`)
    const latest = await view()
    expect(latest.chats.map(({ id, title, number }) => ({ id, title, number }))).toEqual([
      { id: uuid(11), title: null, number: 2 },
      { id: uuid(12), title: 'Hooks', number: 3 },
      { id: uuid(10), title: null, number: 1 },
    ])
    expect(latest).toMatchObject({ activeChatId: uuid(11), messages: [] })
    expect(await view('not-a-chat')).toMatchObject({ activeChatId: uuid(11) })
    expect(await view(uuid(10))).toMatchObject({
      activeChatId: uuid(10),
      messages: [
        { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'Write me a hook' }] },
        { id: 'm2', role: 'assistant', parts: [{ type: 'text', text: '**Hook:** wait for it' }] },
      ],
    })
  })
})
