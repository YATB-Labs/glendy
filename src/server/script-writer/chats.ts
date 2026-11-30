import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '#/server/db/client'
import { brand, scriptChat, scriptWorkspace } from '#/server/db/schema'
import { ownedWorkspace, storedName, type Actor, type Fail } from './workspaces'

function ownedChat(userId: string, chatId: string) {
  return db
    .select({ id: scriptChat.id })
    .from(scriptChat)
    .innerJoin(scriptWorkspace, eq(scriptWorkspace.id, scriptChat.workspaceId))
    .innerJoin(brand, eq(brand.id, scriptWorkspace.brandId))
    .where(and(eq(scriptChat.id, chatId), eq(brand.ownerUserId, userId)))
    .get()
}

export const createChatInput = z.object({
  workspaceId: z.string().min(1),
  /** Made by the client, so a double submit is one chat. */
  id: z.uuid(),
})

/** Starts an untitled chat in the workspace, or returns the one this id already made. */
export async function createChat(
  actor: Actor,
  input: z.infer<typeof createChatInput>,
): Promise<{ ok: true; chatId: string; created: boolean } | Fail<'not_found'>> {
  const owned = await ownedWorkspace(actor.userId, input.workspaceId)
  if (!owned) return { ok: false, error: 'not_found' }
  // In ms: the column default has whole seconds, and chats are numbered and listed by these.
  const now = new Date()
  const [inserted] = await db.batch([
    db
      .insert(scriptChat)
      .values({ id: input.id, workspaceId: owned.id, createdByUserId: actor.userId, createdAt: now, updatedAt: now })
      .onConflictDoNothing()
      .returning({ id: scriptChat.id }),
    db.update(scriptWorkspace).set({ updatedAt: now }).where(eq(scriptWorkspace.id, owned.id)),
  ])
  if (inserted.length > 0) return { ok: true, chatId: input.id, created: true }
  const existing = await db.select({ workspaceId: scriptChat.workspaceId }).from(scriptChat).where(eq(scriptChat.id, input.id)).get()
  return existing?.workspaceId === owned.id ? { ok: true, chatId: input.id, created: false } : { ok: false, error: 'not_found' }
}

export const renameChatInput = z.object({
  chatId: z.string().min(1),
  /** Blank clears the title, so the chat shows its number again. */
  title: z.string(),
})

/** Titles the chat. Any rename, clearing included, is the creator's, so nothing retitles it automatically again. */
export async function renameChat(
  actor: Actor,
  input: z.infer<typeof renameChatInput>,
): Promise<{ ok: true; title: string | null } | Fail<'not_found' | 'too_long'>> {
  const owned = await ownedChat(actor.userId, input.chatId)
  if (!owned) return { ok: false, error: 'not_found' }
  const title = storedName(input.title)
  if (title === undefined) return { ok: false, error: 'too_long' }
  await db.update(scriptChat).set({ title, titleSource: 'user' }).where(eq(scriptChat.id, owned.id))
  return { ok: true, title }
}

export const deleteChatInput = z.object({ chatId: z.string().min(1) })

/** Deletes a chat and its messages. Idempotent: a chat that is gone, or was never the actor's, returns ok. */
export async function deleteChat(actor: Actor, input: z.infer<typeof deleteChatInput>): Promise<{ ok: true }> {
  const owned = await ownedChat(actor.userId, input.chatId)
  if (owned) await db.delete(scriptChat).where(eq(scriptChat.id, owned.id))
  return { ok: true }
}
