import { and, asc, desc, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { MAX_NAME } from '#/lib/script-writer'
import { ownedBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { brand, media, post, scriptChat, scriptMessage, scriptPiece, scriptSource, scriptWorkspace } from '#/server/db/schema'

export type Actor = { userId: string }
export type Fail<E extends string> = { ok: false; error: E }

/** A name as stored: trimmed, and null when blank. Undefined when it is too long to store. */
export function storedName(name: string): string | null | undefined {
  // Without NULs: SQLite's length() stops at the first one, so the length CHECK would reject the name.
  const trimmed = name.replaceAll('\0', '').trim()
  return trimmed.length > MAX_NAME ? undefined : trimmed || null
}

/** The workspace, if the actor owns its brand. */
export function ownedWorkspace(userId: string, workspaceId: string) {
  return db
    .select({ id: scriptWorkspace.id, name: scriptWorkspace.name })
    .from(scriptWorkspace)
    .innerJoin(brand, eq(brand.id, scriptWorkspace.brandId))
    .where(and(eq(scriptWorkspace.id, workspaceId), eq(brand.ownerUserId, userId)))
    .get()
}

export const listWorkspacesInput = z.object({
  /** Defaults to the actor's first brand. */
  brandId: z.string().min(1).optional(),
})

export type WorkspaceListItem = { id: string; name: string | null; pieceCount: number; chatCount: number; updatedAt: Date }

/** The brand's workspaces, most recently used first. */
export async function listWorkspaces(
  actor: Actor,
  input: z.infer<typeof listWorkspacesInput>,
): Promise<{ ok: true; brandId: string; workspaces: WorkspaceListItem[] } | Fail<'not_found'>> {
  const owned = await ownedBrand(actor.userId, input.brandId)
  if (!owned) return { ok: false, error: 'not_found' }
  const workspaces = await db
    .select({
      id: scriptWorkspace.id,
      name: scriptWorkspace.name,
      updatedAt: scriptWorkspace.updatedAt,
      // Spelled out: drizzle writes no table alias in a subquery.
      pieceCount: sql<number>`(select count(*) from ${scriptPiece} p where p.workspace_id = script_workspace.id)`,
      chatCount: sql<number>`(select count(*) from ${scriptChat} c where c.workspace_id = script_workspace.id)`,
    })
    .from(scriptWorkspace)
    .where(eq(scriptWorkspace.brandId, owned.id))
    .orderBy(desc(scriptWorkspace.updatedAt), desc(scriptWorkspace.id))
  return { ok: true, brandId: owned.id, workspaces }
}

export const createWorkspaceInput = z.object({
  brandId: z.string().min(1).optional(),
  /** Made by the client, so a double submit is one workspace. */
  id: z.uuid(),
})

/** Creates an unnamed workspace, or returns the one this id already made. */
export async function createWorkspace(
  actor: Actor,
  input: z.infer<typeof createWorkspaceInput>,
): Promise<{ ok: true; workspaceId: string; created: boolean } | Fail<'not_found'>> {
  const owned = await ownedBrand(actor.userId, input.brandId)
  if (!owned) return { ok: false, error: 'not_found' }
  const inserted = await db
    .insert(scriptWorkspace)
    // In ms: the column default has whole seconds, and the list is ordered by these.
    .values({ id: input.id, brandId: owned.id, createdByUserId: actor.userId, createdAt: new Date(), updatedAt: new Date() })
    .onConflictDoNothing()
    .returning({ id: scriptWorkspace.id })
  if (inserted.length > 0) return { ok: true, workspaceId: input.id, created: true }
  const existing = await db.select({ brandId: scriptWorkspace.brandId }).from(scriptWorkspace).where(eq(scriptWorkspace.id, input.id)).get()
  return existing?.brandId === owned.id ? { ok: true, workspaceId: input.id, created: false } : { ok: false, error: 'not_found' }
}

export const renameWorkspaceInput = z.object({
  workspaceId: z.string().min(1),
  /** Blank clears the name. */
  name: z.string(),
})

/** Names the workspace. Any rename, clearing included, is the creator's, so nothing renames it automatically again. */
export async function renameWorkspace(
  actor: Actor,
  input: z.infer<typeof renameWorkspaceInput>,
): Promise<{ ok: true; name: string | null } | Fail<'not_found' | 'too_long'>> {
  const owned = await ownedWorkspace(actor.userId, input.workspaceId)
  if (!owned) return { ok: false, error: 'not_found' }
  const name = storedName(input.name)
  if (name === undefined) return { ok: false, error: 'too_long' }
  await db.update(scriptWorkspace).set({ name, nameSource: 'user' }).where(eq(scriptWorkspace.id, owned.id))
  return { ok: true, name }
}

export const deleteWorkspaceInput = z.object({ workspaceId: z.string().min(1) })

/**
 * Deletes a workspace with its posts cards, chats and messages. Sources stay: a link source may be in other
 * workspaces, and an upload's media belongs to the brand. Idempotent: a workspace that is gone, or was never the
 * actor's, returns ok.
 */
export async function deleteWorkspace(actor: Actor, input: z.infer<typeof deleteWorkspaceInput>): Promise<{ ok: true }> {
  const owned = await ownedWorkspace(actor.userId, input.workspaceId)
  if (owned) await db.delete(scriptWorkspace).where(eq(scriptWorkspace.id, owned.id))
  return { ok: true }
}

export const getWorkspaceViewInput = z.object({
  workspaceId: z.string().min(1),
  /** The chat to open. Unknown or absent opens the most recently used one. */
  chatId: z.string().min(1).optional(),
})

const workspacePieces = (workspaceId: string) =>
  db
    .select({
      id: scriptPiece.id,
      origin: scriptSource.origin,
      status: scriptSource.status,
      errorCode: scriptSource.errorCode,
      post: { platform: post.platform, authorHandle: post.authorHandle, permalink: post.permalink },
      upload: { fileName: media.fileName },
    })
    .from(scriptPiece)
    .innerJoin(scriptSource, eq(scriptSource.id, scriptPiece.sourceId))
    .leftJoin(post, eq(post.id, scriptSource.postId))
    .leftJoin(media, eq(media.id, scriptSource.mediaId))
    .where(eq(scriptPiece.workspaceId, workspaceId))
    .orderBy(asc(scriptPiece.position), asc(scriptPiece.createdAt))

/** In creation order, which numbers the untitled ones. Ties go to rowid, which is insertion order. */
const workspaceChats = (workspaceId: string) =>
  db
    .select({ id: scriptChat.id, title: scriptChat.title, updatedAt: scriptChat.updatedAt })
    .from(scriptChat)
    .where(eq(scriptChat.workspaceId, workspaceId))
    .orderBy(asc(scriptChat.createdAt), sql`rowid`)

export type PieceView = Awaited<ReturnType<typeof workspacePieces>>[number]
/** `number` is the chat's place in creation order, from 1. */
export type ChatView = { id: string; title: string | null; number: number; updatedAt: Date }

export type WorkspaceView = {
  workspace: { id: string; name: string | null }
  pieces: PieceView[]
  /** Most recently used first. */
  chats: ChatView[]
  activeChatId: string | null
  /** The open chat's turns, in order. */
  messages: Pick<typeof scriptMessage.$inferSelect, 'id' | 'role' | 'parts'>[]
}

/** Everything the workspace page shows: its posts, its chats, and the open chat's messages. */
export async function getWorkspaceView(
  actor: Actor,
  input: z.infer<typeof getWorkspaceViewInput>,
): Promise<{ ok: true; view: WorkspaceView } | Fail<'not_found'>> {
  const owned = await ownedWorkspace(actor.userId, input.workspaceId)
  if (!owned) return { ok: false, error: 'not_found' }
  const [pieces, created] = await Promise.all([workspacePieces(owned.id), workspaceChats(owned.id)])
  const chats = created.map((chat, i) => ({ ...chat, number: i + 1 })).sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || b.number - a.number)
  const active = chats.find((chat) => chat.id === input.chatId) ?? chats[0]
  const messages = active
    ? await db
        .select({ id: scriptMessage.id, role: scriptMessage.role, parts: scriptMessage.parts })
        .from(scriptMessage)
        .where(eq(scriptMessage.chatId, active.id))
        .orderBy(asc(scriptMessage.sequence))
    : []
  return { ok: true, view: { workspace: { id: owned.id, name: owned.name }, pieces, chats, activeChatId: active?.id ?? null, messages } }
}
