// When two rules answer on the same posts (docs/design/auto-replies.md, "Rules"), as conditions on the write itself, so
// two concurrent saves can't both pass. rules.ts saves rules; next-post.ts gives waiting ones their post.
import { sql, type SQL } from 'drizzle-orm'
import type { replyRule } from '#/server/db/schema'

/** The posts a rule answers on. Two rules overlap only with the same scope. */
export type Scope = Pick<typeof replyRule.$inferSelect, 'connectionId' | 'target' | 'mediaId'>

/** SQL: another rule for the same posts has one of these saved keywords. `keywords`: a JSON array, or the column that
 *  holds it on the row being written. */
export const keywordClash = ({ connectionId, target, mediaId }: Scope, ruleId: string, keywords: string | SQL) => sql`EXISTS (
  SELECT 1 FROM reply_rule other, json_each(other.keywords) k
  WHERE other.connection_id = ${connectionId} AND other.target = ${target} AND other.media_id IS ${mediaId} AND other.id <> ${ruleId}
    AND k.value IN (SELECT value FROM json_each(${keywords})))`

/** A second Any comment rule for the same posts, refused by the unique indexes. */
export const isUnique = (error: unknown) => /UNIQUE constraint failed/.test(String((error as Error)?.cause ?? error))
