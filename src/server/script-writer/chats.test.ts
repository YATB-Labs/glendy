import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { createChat, deleteChat, renameChat } = await import('./chats')
const { createWorkspace } = await import('./workspaces')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const W1 = uuid(1)
const W2 = uuid(2)
const C1 = uuid(10)

beforeEach(async () => {
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
  `)
  await createWorkspace(dana, { id: W1 })
  await createWorkspace(eve, { id: W2 })
  harness.current.sqlite.exec(`UPDATE script_workspace SET updated_at = 1`)
  expect(await createChat(dana, { workspaceId: W1, id: C1 })).toEqual({ ok: true, chatId: C1, created: true })
})

describe('createChat', () => {
  it('starts an untitled chat, marks the workspace used, and is idempotent on the client id', async () => {
    expect(await createChat(dana, { workspaceId: W1, id: C1 })).toEqual({ ok: true, chatId: C1, created: false })
    expect(rows(`SELECT id, workspace_id, created_by_user_id, title, title_source FROM script_chat`)).toEqual([
      { id: C1, workspace_id: W1, created_by_user_id: 'u1', title: null, title_source: 'default' },
    ])
    expect(rows(`SELECT id FROM script_workspace WHERE updated_at > 1`)).toEqual([{ id: W1 }])
  })

  it("refuses another user's workspace, and an id another workspace already used", async () => {
    expect(await createChat(dana, { workspaceId: W2, id: uuid(11) })).toEqual({ ok: false, error: 'not_found' })
    expect(await createChat(eve, { workspaceId: W2, id: C1 })).toEqual({ ok: false, error: 'not_found' })
    expect(rows(`SELECT id, workspace_id FROM script_chat`)).toEqual([{ id: C1, workspace_id: W1 }])
  })
})

describe('renameChat', () => {
  it('trims, clears a blank title, and marks every rename as the creator’s', async () => {
    expect(await renameChat(dana, { chatId: C1, title: ' Hooks for Monday ' })).toEqual({ ok: true, title: 'Hooks for Monday' })
    expect(rows(`SELECT title, title_source FROM script_chat`)).toEqual([{ title: 'Hooks for Monday', title_source: 'user' }])
    expect(await renameChat(dana, { chatId: C1, title: '' })).toEqual({ ok: true, title: null })
    expect(rows(`SELECT title, title_source FROM script_chat`)).toEqual([{ title: null, title_source: 'user' }])
  })

  it('refuses a title over 80 characters and a chat that is not the actor’s', async () => {
    expect(await renameChat(dana, { chatId: C1, title: 'x'.repeat(81) })).toEqual({ ok: false, error: 'too_long' })
    expect(await renameChat(eve, { chatId: C1, title: 'Mine' })).toEqual({ ok: false, error: 'not_found' })
    expect(rows(`SELECT title, title_source FROM script_chat`)).toEqual([{ title: null, title_source: 'default' }])
  })
})

describe('deleteChat', () => {
  it("deletes the chat and its messages, is idempotent, and leaves another user's chat alone", async () => {
    harness.current.sqlite.exec(`INSERT INTO script_message (id, chat_id, role, parts, sequence) VALUES ('m1', '${C1}', 'user', '[]', 0)`)
    expect(await deleteChat(eve, { chatId: C1 })).toEqual({ ok: true })
    expect(rows(`SELECT count(*) AS n FROM script_chat`)).toEqual([{ n: 1 }])
    expect(await deleteChat(dana, { chatId: C1 })).toEqual({ ok: true })
    expect(await deleteChat(dana, { chatId: C1 })).toEqual({ ok: true })
    expect(rows(`SELECT (SELECT count(*) FROM script_chat) AS c, (SELECT count(*) FROM script_message) AS m`)).toEqual([{ c: 0, m: 0 }])
  })
})
